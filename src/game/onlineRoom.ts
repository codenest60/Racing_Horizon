import Peer, { type DataConnection } from 'peerjs';
import {
  LANE_CENTERS,
  ONLINE_MAX_PLAYERS,
  type OnlineChatMessage,
  type OnlineRacerState,
} from './types';

type OnlineWireMsg =
  | { type: 'join'; racer: OnlineRacerState }
  | { type: 'roster'; racers: OnlineRacerState[]; status: 'searching' | 'countdown' | 'racing'; seed: number; countdownSec: number }
  | { type: 'countdown'; sec: number }
  | { type: 'start'; seed: number; racers: OnlineRacerState[] }
  | { type: 'state'; racer: OnlineRacerState }
  | { type: 'chat'; msg: OnlineChatMessage }
  | { type: 'leave'; id: string };

const HUB_PEER_ID = 'apexcut3d-v1-online-pub-1';
const BC_CHANNEL = 'apexcut3d-online-pub-1';
const LOBBY_COUNTDOWN_SEC = 3;
const ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
];

export interface OnlineRoomCallbacks {
  onChange: () => void;
  onStartRace: (seed: number) => void;
}

export class OnlineRoom {
  public readonly selfId = `p-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  public status: 'idle' | 'searching' | 'countdown' | 'racing' | 'finished' = 'idle';
  public statusMessage = 'Waiting for 10 real players to join.';
  public transport: 'webrtc' | 'local' | 'solo' = 'solo';
  public lobbyCountdownSec = LOBBY_COUNTDOWN_SEC;
  public seed = 42001;

  public readonly racers = new Map<string, OnlineRacerState>();
  public readonly chatMessages: OnlineChatMessage[] = [];

  private peer: Peer | null = null;
  private isHub = false;
  private hubConn: DataConnection | null = null;
  private readonly peerConns = new Map<string, DataConnection>();
  private readonly peerToRacerId = new Map<string, string>();
  private bc: BroadcastChannel | null = null;
  private lobbyTimerAccum = 0;
  private stateSendAccum = 0;
  private active = false;
  private localName = 'RACER';
  private localCarId = 'gt86';
  private localPaintHex = '#e11d48';
  private beforeUnloadHandler: (() => void) | null = null;

  constructor(private readonly callbacks: OnlineRoomCallbacks) {}

  public isActive(): boolean {
    return this.active;
  }

  public isCoordinator(): boolean {
    if (this.isHub) return true;
    if (this.hubConn) return false;
    // In pure BroadcastChannel mode (no WebRTC hub), lowest ID coordinates start
    const ids = Array.from(this.racers.keys()).sort();
    return ids.length > 0 && ids[0] === this.selfId;
  }

  public joinLobby(name: string, carId: string, paintHex: string): void {
    this.leave();
    this.active = true;
    this.localName = (name.trim() || 'RACER').slice(0, 16).toUpperCase();
    this.localCarId = carId;
    this.localPaintHex = paintHex;
    this.status = 'searching';
    this.lobbyCountdownSec = LOBBY_COUNTDOWN_SEC;
    this.lobbyTimerAccum = 0;
    this.stateSendAccum = 0;
    this.seed = Math.floor(Math.random() * 999999) + 1;
    this.racers.clear();
    this.chatMessages.length = 0;

    this.racers.set(this.selfId, {
      id: this.selfId,
      name: this.localName,
      carId: this.localCarId,
      paintHex: this.localPaintHex,
      isSelf: true,
      x: LANE_CENTERS[2],
      distanceM: 0,
      speedKmh: 72,
      score: 0,
      braking: false,
      nitro: false,
      crashed: false,
      finished: false,
      finishTimeSec: 0,
      lossTimeSec: 0,
    });

    this.addSystemChat(`${this.localName} joined the 20km lobby.`);
    this.openBroadcastChannel();
    this.tryOpenPeerHub();

    this.beforeUnloadHandler = () => {
      this.broadcastLeave();
    };
    window.addEventListener('beforeunload', this.beforeUnloadHandler);

    this.updateWaitingMessage();
    this.callbacks.onChange();
  }

  private updateWaitingMessage(): void {
    const count = this.racers.size;
    if (count < 2) {
      this.statusMessage = `Waiting for at least 1 friend to join (${count}/${ONLINE_MAX_PLAYERS})...`;
    } else if (count < ONLINE_MAX_PLAYERS) {
      this.statusMessage = `${count}/${ONLINE_MAX_PLAYERS} players ready! Click START RACE or wait for more.`;
    } else if (this.status === 'countdown') {
      this.statusMessage = `10/10 players ready! Starting in ${this.lobbyCountdownSec}s...`;
    } else {
      this.statusMessage = `10/10 players connected! Launching race...`;
    }
  }

  public updateLocalIdentity(name: string, carId: string, paintHex: string): void {
    this.localName = (name.trim() || 'RACER').slice(0, 16).toUpperCase();
    this.localCarId = carId;
    this.localPaintHex = paintHex;
    const me = this.racers.get(this.selfId);
    if (me) {
      me.name = this.localName;
      me.carId = carId;
      me.paintHex = paintHex;
      if (this.active) {
        this.sendWire({ type: 'state', racer: { ...me, isSelf: false } });
      }
      this.callbacks.onChange();
    }
  }

  private openBroadcastChannel(): void {
    if (typeof BroadcastChannel === 'undefined') return;
    this.bc = new BroadcastChannel(BC_CHANNEL);
    this.bc.onmessage = (ev: MessageEvent<{ senderId: string; msg: OnlineWireMsg }>) => {
      const data = ev.data;
      if (!data || data.senderId === this.selfId || !data.msg) return;
      if (this.transport === 'solo') this.transport = 'local';
      this.handleIncoming(data.msg, false);
      if (data.msg.type === 'join' && (this.status === 'searching' || this.status === 'countdown')) {
        const me = this.racers.get(this.selfId);
        if (me) {
          this.bc?.postMessage({
            senderId: this.selfId,
            msg: { type: 'state', racer: { ...me, isSelf: false } } satisfies OnlineWireMsg,
          });
        }
      }
    };

    const me = this.racers.get(this.selfId);
    if (me) {
      this.bc.postMessage({
        senderId: this.selfId,
        msg: { type: 'join', racer: { ...me, isSelf: false } } satisfies OnlineWireMsg,
      });
    }
  }

  private tryOpenPeerHub(): void {
    try {
      const peer = new Peer(HUB_PEER_ID, {
        config: { iceServers: ICE_SERVERS },
      });
      this.peer = peer;

      peer.on('open', () => {
        this.isHub = true;
        if (this.transport === 'solo') this.transport = 'webrtc';
        this.updateWaitingMessage();
        this.callbacks.onChange();
      });

      peer.on('connection', (conn) => {
        this.setupHubClientConn(conn);
      });

      peer.on('error', (err) => {
        const type = (err as { type?: string })?.type ?? '';
        if (type === 'unavailable-id') {
          this.isHub = false;
          try {
            peer.destroy();
          } catch {
            // ignore
          }
          this.connectAsPeerClient();
        } else if (this.transport === 'solo') {
          this.statusMessage = `Online signaling unavailable. Waiting for players (${this.racers.size}/${ONLINE_MAX_PLAYERS}).`;
          this.callbacks.onChange();
        }
      });
    } catch {
      this.statusMessage = `Waiting for players (${this.racers.size}/${ONLINE_MAX_PLAYERS}).`;
      this.callbacks.onChange();
    }
  }

  private connectAsPeerClient(): void {
    try {
      const peer = new Peer({
        config: { iceServers: ICE_SERVERS },
      });
      this.peer = peer;

      peer.on('open', () => {
        const conn = peer.connect(HUB_PEER_ID, { reliable: true });
        this.hubConn = conn;

        conn.on('open', () => {
          this.transport = 'webrtc';
          const me = this.racers.get(this.selfId);
          if (me) {
            conn.send({ type: 'join', racer: { ...me, isSelf: false } } satisfies OnlineWireMsg);
          }
          this.updateWaitingMessage();
          this.callbacks.onChange();
        });

        conn.on('data', (raw) => {
          this.handleIncoming(raw as OnlineWireMsg, false);
        });

        conn.on('close', () => {
          this.hubConn = null;
          this.statusMessage = 'Disconnected from online lobby host.';
          this.callbacks.onChange();
        });
      });

      peer.on('error', () => {
        this.hubConn = null;
        this.statusMessage = 'Could not reach lobby host. Retrying or waiting in local tab mode.';
        this.callbacks.onChange();
      });
    } catch {
      // keep BroadcastChannel alive
    }
  }

  private setupHubClientConn(conn: DataConnection): void {
    // Strictly cap lobby at 10 real players
    if (this.racers.size >= ONLINE_MAX_PLAYERS || this.status === 'racing') {
      conn.close();
      return;
    }
    this.peerConns.set(conn.peer, conn);
    this.transport = 'webrtc';

    conn.on('open', () => {
      const rosterMsg: OnlineWireMsg = {
        type: 'roster',
        racers: Array.from(this.racers.values()).map((r) => ({ ...r, isSelf: false })),
        status: this.status === 'racing' || this.status === 'finished' ? 'racing' : this.status === 'countdown' ? 'countdown' : 'searching',
        seed: this.seed,
        countdownSec: this.lobbyCountdownSec,
      };
      conn.send(rosterMsg);
    });

    conn.on('data', (raw) => {
      const msg = raw as OnlineWireMsg;
      if (msg.type === 'join' || msg.type === 'state') {
        this.peerToRacerId.set(conn.peer, msg.racer.id);
      }
      this.handleIncoming(msg, true, conn.peer);
    });

    conn.on('close', () => {
      this.peerConns.delete(conn.peer);
      const rid = this.peerToRacerId.get(conn.peer);
      this.peerToRacerId.delete(conn.peer);
      if (rid) {
        this.removeRacerById(rid, true);
      }
    });
  }

  private sendWire(msg: OnlineWireMsg, excludePeerId?: string): void {
    if (this.bc) {
      this.bc.postMessage({ senderId: this.selfId, msg });
    }
    if (this.isHub) {
      for (const [pid, conn] of this.peerConns) {
        if (pid === excludePeerId || !conn.open) continue;
        conn.send(msg);
      }
    } else if (this.hubConn && this.hubConn.open) {
      this.hubConn.send(msg);
    }
  }

  private checkLobbyReadyState(): void {
    if (this.status !== 'searching' && this.status !== 'countdown') return;

    if (this.racers.size >= ONLINE_MAX_PLAYERS) {
      if (this.status === 'searching') {
        this.status = 'countdown';
        this.lobbyCountdownSec = LOBBY_COUNTDOWN_SEC;
        this.lobbyTimerAccum = 0;
        this.addSystemChat('10/10 real players joined! Starting in 3s...');
        if (this.isCoordinator()) {
          this.sendWire({ type: 'countdown', sec: this.lobbyCountdownSec });
        }
      }
    } else if (this.status === 'countdown') {
      // Someone left before race started — cancel countdown and wait again!
      this.status = 'searching';
      this.lobbyCountdownSec = LOBBY_COUNTDOWN_SEC;
      this.lobbyTimerAccum = 0;
      this.addSystemChat(`Player left. Waiting for ${ONLINE_MAX_PLAYERS} players (${this.racers.size}/${ONLINE_MAX_PLAYERS}).`);
    }
    this.updateWaitingMessage();
  }

  private handleIncoming(msg: OnlineWireMsg, relayFromHub: boolean, fromPeerId?: string): void {
    if (!this.active) return;

    if (msg.type === 'join') {
      if (msg.racer.id === this.selfId) return;
      if (this.racers.size >= ONLINE_MAX_PLAYERS && !this.racers.has(msg.racer.id)) return;
      const existed = this.racers.has(msg.racer.id);
      this.racers.set(msg.racer.id, { ...msg.racer, isSelf: false });
      if (!existed) {
        this.addSystemChat(`${msg.racer.name} joined (${this.racers.size}/${ONLINE_MAX_PLAYERS})!`);
      }
      this.checkLobbyReadyState();
      if (relayFromHub) this.sendWire(msg, fromPeerId);
      this.callbacks.onChange();
      return;
    }

    if (msg.type === 'roster') {
      this.seed = msg.seed;
      this.lobbyCountdownSec = msg.countdownSec;
      for (const r of msg.racers) {
        if (r.id === this.selfId) continue;
        this.racers.set(r.id, { ...r, isSelf: false });
      }
      this.checkLobbyReadyState();
      this.callbacks.onChange();
      return;
    }

    if (msg.type === 'countdown') {
      if (this.racers.size >= ONLINE_MAX_PLAYERS) {
        this.status = 'countdown';
        this.lobbyCountdownSec = msg.sec;
        this.updateWaitingMessage();
        this.callbacks.onChange();
      }
      return;
    }

    if (msg.type === 'start') {
      this.seed = msg.seed;
      const me = this.racers.get(this.selfId);
      this.racers.clear();
      if (me) {
        me.distanceM = 0;
        me.crashed = false;
        me.finished = false;
        me.finishTimeSec = 0;
        me.lossTimeSec = 0;
        me.score = 0;
        this.racers.set(this.selfId, me);
      }
      for (const r of msg.racers) {
        if (r.id === this.selfId) continue;
        this.racers.set(r.id, { ...r, isSelf: false });
      }
      this.status = 'racing';
      this.addSystemChat('20 KM Race started! Good luck!');
      this.callbacks.onStartRace(this.seed);
      return;
    }

    if (msg.type === 'state') {
      if (msg.racer.id === this.selfId) return;
      const existed = this.racers.has(msg.racer.id);
      if (!existed && this.status === 'racing') return; // Don't re-add players who already left
      if (!existed && this.racers.size >= ONLINE_MAX_PLAYERS) return;
      this.racers.set(msg.racer.id, { ...msg.racer, isSelf: false });
      if (!existed && (this.status === 'searching' || this.status === 'countdown')) {
        this.addSystemChat(`${msg.racer.name} joined (${this.racers.size}/${ONLINE_MAX_PLAYERS})!`);
        this.checkLobbyReadyState();
        this.callbacks.onChange();
      }
      if (relayFromHub) this.sendWire(msg, fromPeerId);
      return;
    }

    if (msg.type === 'chat') {
      if (this.chatMessages.some((c) => c.id === msg.msg.id)) return;
      this.pushChat(msg.msg);
      if (relayFromHub) this.sendWire(msg, fromPeerId);
      this.callbacks.onChange();
      return;
    }

    if (msg.type === 'leave') {
      this.removeRacerById(msg.id, relayFromHub, fromPeerId);
    }
  }

  private removeRacerById(id: string, relay: boolean, excludePeerId?: string): void {
    const r = this.racers.get(id);
    if (!r) return;
    this.racers.delete(id);
    this.addSystemChat(`${r.name} left — removed from scoreboard.`);
    this.checkLobbyReadyState();
    if (relay) {
      this.sendWire({ type: 'leave', id }, excludePeerId);
    }
    this.callbacks.onChange();
  }

  public startNow(): boolean {
    if (!this.active || this.status === 'racing') return false;
    if (this.racers.size < 2) return false;
    this.launchRace(true);
    return true;
  }

  private launchRace(allowEarly = false): void {
    const minRequired = allowEarly ? 2 : ONLINE_MAX_PLAYERS;
    if (this.racers.size < minRequired) {
      this.checkLobbyReadyState();
      this.callbacks.onChange();
      return;
    }
    this.seed = Math.floor(Math.random() * 999999) + 1;
    for (const r of this.racers.values()) {
      r.distanceM = 0;
      r.crashed = false;
      r.finished = false;
      r.finishTimeSec = 0;
      r.lossTimeSec = 0;
      r.score = 0;
      r.speedKmh = 72;
    }

    const startMsg: OnlineWireMsg = {
      type: 'start',
      seed: this.seed,
      racers: Array.from(this.racers.values()).map((r) => ({ ...r, isSelf: false })),
    };
    this.sendWire(startMsg);
    this.status = 'racing';
    this.addSystemChat(`20 KM Race started with ${this.racers.size} players!`);
    this.callbacks.onStartRace(this.seed);
  }

  public tickLobby(rawDt: number): void {
    if (!this.active || this.status !== 'countdown') return;
    if (this.racers.size < ONLINE_MAX_PLAYERS) {
      this.checkLobbyReadyState();
      this.callbacks.onChange();
      return;
    }
    if (!this.isCoordinator()) return;

    this.lobbyTimerAccum += rawDt;
    if (this.lobbyTimerAccum >= 1) {
      this.lobbyTimerAccum -= 1;
      this.lobbyCountdownSec = Math.max(0, this.lobbyCountdownSec - 1);
      if (this.lobbyCountdownSec <= 0) {
        this.launchRace();
      } else {
        this.sendWire({ type: 'countdown', sec: this.lobbyCountdownSec });
        this.updateWaitingMessage();
        this.callbacks.onChange();
      }
    }
  }

  public tickRace(
    rawDt: number,
    selfState: {
      x: number;
      distanceM: number;
      speedKmh: number;
      score: number;
      braking: boolean;
      nitro: boolean;
      crashed: boolean;
      finished: boolean;
      finishTimeSec: number;
      lossTimeSec: number;
    }
  ): void {
    if (!this.active) return;

    const me = this.racers.get(this.selfId);
    if (me) {
      me.x = selfState.x;
      me.distanceM = selfState.distanceM;
      me.speedKmh = selfState.speedKmh;
      me.score = selfState.score;
      me.braking = selfState.braking;
      me.nitro = selfState.nitro;
      me.crashed = selfState.crashed;
      me.finished = selfState.finished;
      me.finishTimeSec = selfState.finishTimeSec;
      me.lossTimeSec = selfState.lossTimeSec;
    }

    // Broadcast local player state at ~15 Hz
    this.stateSendAccum += rawDt;
    if (this.stateSendAccum >= 0.066 && me) {
      this.stateSendAccum = 0;
      this.sendWire({ type: 'state', racer: { ...me, isSelf: false } });
    }
  }

  public sendChat(rawText: string): void {
    const text = rawText.trim().slice(0, 80);
    if (!text || !this.active) return;
    const msg: OnlineChatMessage = {
      id: `c-${this.selfId}-${Date.now()}`,
      senderId: this.selfId,
      senderName: this.localName,
      text,
      color: '#38bdf8',
      timestamp: Date.now(),
    };
    this.pushChat(msg);
    this.sendWire({ type: 'chat', msg });
    this.callbacks.onChange();
  }

  private addSystemChat(text: string): void {
    this.pushChat({
      id: `sys-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      senderId: 'system',
      senderName: 'SYSTEM',
      text,
      color: '#fde047',
      system: true,
      timestamp: Date.now(),
    });
  }

  private pushChat(msg: OnlineChatMessage): void {
    this.chatMessages.push(msg);
    if (this.chatMessages.length > 35) {
      this.chatMessages.shift();
    }
  }

  public getSortedRacers(): OnlineRacerState[] {
    return Array.from(this.racers.values()).sort((a, b) => {
      if (a.finished !== b.finished) return a.finished ? -1 : 1;
      if (a.finished && b.finished) return a.finishTimeSec - b.finishTimeSec;
      if (Math.abs(b.distanceM - a.distanceM) > 0.5) return b.distanceM - a.distanceM;
      return b.score - a.score;
    });
  }

  public getMyRank(): number {
    const sorted = this.getSortedRacers();
    const idx = sorted.findIndex((r) => r.id === this.selfId);
    return idx >= 0 ? idx + 1 : sorted.length;
  }

  private broadcastLeave(): void {
    try {
      this.sendWire({ type: 'leave', id: this.selfId });
    } catch {
      // ignore during unload
    }
  }

  public leave(): void {
    if (this.active) {
      this.broadcastLeave();
    }
    if (this.beforeUnloadHandler) {
      window.removeEventListener('beforeunload', this.beforeUnloadHandler);
      this.beforeUnloadHandler = null;
    }
    if (this.bc) {
      this.bc.close();
      this.bc = null;
    }
    for (const conn of this.peerConns.values()) {
      try {
        conn.close();
      } catch {
        // ignore
      }
    }
    this.peerConns.clear();
    this.peerToRacerId.clear();
    if (this.hubConn) {
      try {
        this.hubConn.close();
      } catch {
        // ignore
      }
      this.hubConn = null;
    }
    if (this.peer) {
      try {
        this.peer.destroy();
      } catch {
        // ignore
      }
      this.peer = null;
    }
    this.isHub = false;
    this.active = false;
    this.status = 'idle';
    this.transport = 'solo';
    this.racers.clear();
    this.chatMessages.length = 0;
  }
}
