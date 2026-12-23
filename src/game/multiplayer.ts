import Peer, { type DataConnection } from 'peerjs';
import {
  MP_CODE_TTL_MS,
  MP_MAX_PLAYERS,
  type MpConnStatus,
  type MpMatchConfig,
  type MpPlayerState,
  type MpRole,
} from './types';

export interface MpHelloMsg {
  type: 'hello';
  playerId: string;
  role: MpRole;
  name: string;
  carId: string;
  paintHex: string;
}

export interface MpRosterMsg {
  type: 'roster';
  players: MpPlayerState[];
  config: MpMatchConfig;
  codeExpiresAt: number;
  started: boolean;
}

export interface MpConfigMsg {
  type: 'config';
  config: MpMatchConfig;
}

export interface MpStartMsg {
  type: 'start';
  config: MpMatchConfig;
  players: MpPlayerState[];
}

export interface MpStateMsg {
  type: 'state';
  playerId: string;
  x: number;
  distanceM: number;
  speedKmh: number;
  score: number;
  braking: boolean;
  nitro: boolean;
  crashed: boolean;
  finished: boolean;
  finishTimeSec: number;
  carId: string;
  paintHex: string;
  name: string;
}

export interface MpRematchMsg {
  type: 'rematch';
  playerId: string;
}

export interface MpLeaveMsg {
  type: 'leave';
  playerId: string;
}

export interface MpHostClosedMsg {
  type: 'host-closed';
  message: string;
}

export interface MpErrorMsg {
  type: 'error';
  reason: 'expired' | 'full' | 'started' | 'not-found';
  message: string;
}

export type MpMessage =
  | MpHelloMsg
  | MpRosterMsg
  | MpConfigMsg
  | MpStartMsg
  | MpStateMsg
  | MpRematchMsg
  | MpLeaveMsg
  | MpHostClosedMsg
  | MpErrorMsg;

interface BroadcastEnvelope {
  senderId: string;
  payload: MpMessage;
}

export interface MpCallbacks {
  onStatus: (status: MpConnStatus, message: string, transport: 'webrtc' | 'local' | 'none') => void;
  onMessage: (msg: MpMessage, fromPeerId?: string) => void;
  onHostClosed: (message: string) => void;
  onPlayerDisconnected: (playerId: string) => void;
  onCodeUpdated: (roomCode: string, expiresAt: number, expired: boolean) => void;
  getRosterSnapshot: () => { players: MpPlayerState[]; config: MpMatchConfig; started: boolean };
}

const PEER_PREFIX = 'apexcut3d-v2-friends-';
const ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
];

export const HOST_CLOSED_DEFAULT_MSG = 'Host game off kore diyeche. Game close kora hoyeche.';

export function generateRoomCode(exclude?: Set<string>): string {
  for (let attempt = 0; attempt < 25; attempt++) {
    let num: number;
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      const buf = new Uint32Array(1);
      crypto.getRandomValues(buf);
      num = 100000 + (buf[0] % 900000);
    } else {
      num = 100000 + Math.floor(Math.random() * 900000);
    }
    const code = String(num);
    if (!exclude || !exclude.has(code)) {
      return code;
    }
  }
  return String(100000 + (Date.now() % 900000));
}

export function normalizeRoomCode(raw: string): string {
  return raw.replace(/\D/g, '').slice(0, 6);
}

export class MultiplayerClient {
  public readonly playerId = `u-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  public role: MpRole | null = null;
  public roomCode = '';
  public codeExpiresAt = 0;
  public codeExpired = false;
  public transport: 'webrtc' | 'local' | 'none' = 'none';
  public status: MpConnStatus = 'idle';

  private peer: Peer | null = null;
  private hostConn: DataConnection | null = null;
  private readonly guestConns = new Map<string, DataConnection>();
  private readonly peerToPlayerId = new Map<string, string>();
  private readonly usedCodes = new Set<string>();
  private bc: BroadcastChannel | null = null;
  private joinTimer: number | null = null;
  private expiryTimer: number | null = null;
  private closingTimer: number | null = null;
  private beforeUnloadHandler: (() => void) | null = null;
  private peerReady = false;
  private connected = false;
  private myHello: MpHelloMsg | null = null;
  private hostRetries = 0;
  private hostClosedNotified = false;

  constructor(private readonly callbacks: MpCallbacks) {}

  private setStatus(status: MpConnStatus, message: string): void {
    this.status = status;
    this.callbacks.onStatus(status, message, this.transport);
  }

  public isConnected(): boolean {
    return this.connected;
  }

  public getCodeRemainingSec(): number {
    if (!this.codeExpiresAt) return 0;
    return Math.max(0, Math.ceil((this.codeExpiresAt - Date.now()) / 1000));
  }

  public isCodeExpired(): boolean {
    if (!this.codeExpiresAt) return false;
    return this.codeExpired || Date.now() >= this.codeExpiresAt;
  }

  private startExpiryTimer(): void {
    this.stopExpiryTimer();
    this.expiryTimer = window.setInterval(() => {
      if (!this.codeExpiresAt) return;
      const expired = Date.now() >= this.codeExpiresAt;
      if (expired && !this.codeExpired) {
        this.codeExpired = true;
        if (this.role === 'host') {
          this.setStatus(
            this.guestConns.size > 0 || this.connected ? 'connected' : 'waiting',
            `Join code ${this.roomCode} expired (5 min). Click NEW CODE for a fresh code.`
          );
        }
      }
      this.callbacks.onCodeUpdated(this.roomCode, this.codeExpiresAt, this.codeExpired);
    }, 1000);
  }

  private stopExpiryTimer(): void {
    if (this.expiryTimer !== null) {
      window.clearInterval(this.expiryTimer);
      this.expiryTimer = null;
    }
  }

  private attachBeforeUnload(): void {
    this.detachBeforeUnload();
    this.beforeUnloadHandler = () => {
      if (this.role === 'host') {
        this.send({ type: 'host-closed', message: HOST_CLOSED_DEFAULT_MSG });
      } else if (this.connected) {
        this.send({ type: 'leave', playerId: this.playerId });
      }
    };
    window.addEventListener('beforeunload', this.beforeUnloadHandler);
  }

  private detachBeforeUnload(): void {
    if (this.beforeUnloadHandler) {
      window.removeEventListener('beforeunload', this.beforeUnloadHandler);
      this.beforeUnloadHandler = null;
    }
  }

  private openLocalChannel(code: string): void {
    this.closeLocalChannel();
    if (typeof BroadcastChannel === 'undefined') return;
    this.bc = new BroadcastChannel(`apexcut3d-friends-${code}`);
    this.bc.onmessage = (ev: MessageEvent<BroadcastEnvelope>) => {
      const env = ev.data;
      if (!env || env.senderId === this.playerId || !env.payload) return;
      const msg = env.payload;

      if (msg.type === 'host-closed') {
        if (this.role === 'guest') {
          this.triggerHostClosed(msg.message || HOST_CLOSED_DEFAULT_MSG);
        }
        return;
      }

      if (this.role === 'host') {
        if (msg.type === 'hello') {
          if (this.isCodeExpired()) {
            this.bc?.postMessage({
              senderId: this.playerId,
              payload: {
                type: 'error',
                reason: 'expired',
                message: 'Join code expired (5 min limit). Ask the host for a new code.',
              },
            } satisfies BroadcastEnvelope);
            return;
          }
          const snap = this.callbacks.getRosterSnapshot();
          if (snap.started) {
            this.bc?.postMessage({
              senderId: this.playerId,
              payload: {
                type: 'error',
                reason: 'started',
                message: 'Race already started. Wait for the next round.',
              },
            } satisfies BroadcastEnvelope);
            return;
          }
          if (snap.players.length >= MP_MAX_PLAYERS) {
            this.bc?.postMessage({
              senderId: this.playerId,
              payload: {
                type: 'error',
                reason: 'full',
                message: `Room is full (${MP_MAX_PLAYERS}/${MP_MAX_PLAYERS}).`,
              },
            } satisfies BroadcastEnvelope);
            return;
          }
          if (this.transport === 'none') this.transport = 'local';
          this.connected = true;
          this.callbacks.onMessage(msg);
          const updated = this.callbacks.getRosterSnapshot();
          this.bc?.postMessage({
            senderId: this.playerId,
            payload: {
              type: 'roster',
              players: updated.players.map((p) => ({ ...p, isSelf: false })),
              config: updated.config,
              codeExpiresAt: this.codeExpiresAt,
              started: updated.started,
            },
          } satisfies BroadcastEnvelope);
          this.setStatus('connected', `${updated.players.length} players in room (Local Tabs)`);
          return;
        }
        if (msg.type === 'leave') {
          this.callbacks.onPlayerDisconnected(msg.playerId);
          return;
        }
        this.callbacks.onMessage(msg);
        return;
      }

      // Guest handling local channel messages
      if (msg.type === 'error') {
        this.clearJoinTimer();
        this.setStatus('error', msg.message);
        return;
      }
      if (!this.connected && (msg.type === 'roster' || msg.type === 'hello')) {
        this.transport = 'local';
        this.connected = true;
        this.clearJoinTimer();
        this.closePeer();
        if (msg.type === 'roster') {
          this.codeExpiresAt = msg.codeExpiresAt;
          this.codeExpired = Date.now() >= msg.codeExpiresAt;
          this.startExpiryTimer();
        }
        this.setStatus('connected', 'Connected to Host (Local Tabs)');
      }
      if (msg.type === 'leave') {
        this.callbacks.onPlayerDisconnected(msg.playerId);
        return;
      }
      this.callbacks.onMessage(msg);
    };
  }

  private closeLocalChannel(): void {
    if (this.bc) {
      this.bc.close();
      this.bc = null;
    }
  }

  private closePeer(): void {
    for (const conn of this.guestConns.values()) {
      try {
        conn.close();
      } catch {
        // ignore
      }
    }
    this.guestConns.clear();
    this.peerToPlayerId.clear();
    if (this.hostConn) {
      try {
        this.hostConn.close();
      } catch {
        // ignore
      }
      this.hostConn = null;
    }
    if (this.peer) {
      try {
        this.peer.destroy();
      } catch {
        // ignore
      }
      this.peer = null;
    }
    this.peerReady = false;
  }

  private clearJoinTimer(): void {
    if (this.joinTimer !== null) {
      window.clearTimeout(this.joinTimer);
      this.joinTimer = null;
    }
  }

  private triggerHostClosed(message: string): void {
    if (this.hostClosedNotified) return;
    this.hostClosedNotified = true;
    const msg = message || HOST_CLOSED_DEFAULT_MSG;
    this.disconnect(false);
    this.callbacks.onHostClosed(msg);
  }

  private bindGuestConnectionOnHost(conn: DataConnection): void {
    conn.on('open', () => {
      if (this.isCodeExpired()) {
        conn.send({
          type: 'error',
          reason: 'expired',
          message: 'Join code expired (5 min limit). Ask the host for a new code.',
        } satisfies MpErrorMsg);
        window.setTimeout(() => {
          try {
            conn.close();
          } catch {
            // ignore
          }
        }, 120);
        return;
      }
      const snap = this.callbacks.getRosterSnapshot();
      if (snap.started) {
        conn.send({
          type: 'error',
          reason: 'started',
          message: 'Race already started. Wait for the next round.',
        } satisfies MpErrorMsg);
        window.setTimeout(() => {
          try {
            conn.close();
          } catch {
            // ignore
          }
        }, 120);
        return;
      }
      if (snap.players.length >= MP_MAX_PLAYERS) {
        conn.send({
          type: 'error',
          reason: 'full',
          message: `Room is full (${MP_MAX_PLAYERS}/${MP_MAX_PLAYERS}).`,
        } satisfies MpErrorMsg);
        window.setTimeout(() => {
          try {
            conn.close();
          } catch {
            // ignore
          }
        }, 120);
        return;
      }

      this.guestConns.set(conn.peer, conn);
      this.transport = 'webrtc';
      this.connected = true;

      conn.send({
        type: 'roster',
        players: snap.players.map((p) => ({ ...p, isSelf: false })),
        config: snap.config,
        codeExpiresAt: this.codeExpiresAt,
        started: snap.started,
      } satisfies MpRosterMsg);
    });

    conn.on('data', (raw) => {
      const msg = raw as MpMessage;
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'hello') {
        this.peerToPlayerId.set(conn.peer, msg.playerId);
        this.callbacks.onMessage(msg, conn.peer);
        this.relayFromHost(msg, conn.peer);
        const snap = this.callbacks.getRosterSnapshot();
        this.setStatus('connected', `${snap.players.length} players ready (Online PC)`);
        return;
      }
      if (msg.type === 'leave') {
        this.handleGuestDisconnected(conn.peer);
        return;
      }
      if (msg.type === 'state') {
        this.peerToPlayerId.set(conn.peer, msg.playerId);
      }
      this.callbacks.onMessage(msg, conn.peer);
      this.relayFromHost(msg, conn.peer);
    });

    conn.on('close', () => {
      this.handleGuestDisconnected(conn.peer);
    });

    conn.on('error', () => {
      this.handleGuestDisconnected(conn.peer);
    });
  }

  private handleGuestDisconnected(peerId: string): void {
    const existed = this.guestConns.delete(peerId);
    const pid = this.peerToPlayerId.get(peerId);
    this.peerToPlayerId.delete(peerId);
    if (!existed && !pid) return;
    if (pid) {
      this.callbacks.onPlayerDisconnected(pid);
      this.relayFromHost({ type: 'leave', playerId: pid }, peerId);
    }
    const snap = this.callbacks.getRosterSnapshot();
    const otherCount = snap.players.filter((p) => !p.isSelf).length;
    if (otherCount === 0) {
      this.connected = false;
      this.setStatus('waiting', this.isCodeExpired() ? `Code ${this.roomCode} expired. Click NEW CODE.` : `Room ${this.roomCode} ready! Share 6-digit code with friends.`);
    } else {
      this.setStatus('connected', `${snap.players.length} players ready (Online PC)`);
    }
  }

  private bindHostConnectionOnGuest(conn: DataConnection): void {
    this.hostConn = conn;

    conn.on('open', () => {
      if (this.connected && this.transport === 'local') {
        conn.close();
        return;
      }
      this.transport = 'webrtc';
      this.connected = true;
      this.clearJoinTimer();
      this.setStatus('connected', 'Connected to Host (Online PC)');
      if (this.myHello) {
        conn.send(this.myHello);
      }
    });

    conn.on('data', (raw) => {
      const msg = raw as MpMessage;
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'host-closed') {
        this.triggerHostClosed(msg.message || HOST_CLOSED_DEFAULT_MSG);
        return;
      }
      if (msg.type === 'error') {
        this.clearJoinTimer();
        this.connected = false;
        this.setStatus('error', msg.message);
        return;
      }
      if (msg.type === 'roster') {
        this.codeExpiresAt = msg.codeExpiresAt;
        this.codeExpired = Date.now() >= msg.codeExpiresAt;
        this.startExpiryTimer();
        this.callbacks.onCodeUpdated(this.roomCode, this.codeExpiresAt, this.codeExpired);
      }
      if (msg.type === 'leave') {
        this.callbacks.onPlayerDisconnected(msg.playerId);
        return;
      }
      this.callbacks.onMessage(msg);
    });

    conn.on('close', () => {
      if (this.role === 'guest' && this.connected && this.transport === 'webrtc') {
        this.triggerHostClosed(HOST_CLOSED_DEFAULT_MSG);
      }
    });

    conn.on('error', () => {
      if (!this.connected) {
        this.setStatus('error', 'Connection error. Check the code and host status.');
      }
    });
  }

  private relayFromHost(msg: MpMessage, excludePeerId?: string): void {
    for (const [pid, conn] of this.guestConns) {
      if (pid === excludePeerId || !conn.open) continue;
      try {
        conn.send(msg);
      } catch {
        // ignore broken conn
      }
    }
    if (this.bc) {
      this.bc.postMessage({ senderId: this.playerId, payload: msg } satisfies BroadcastEnvelope);
    }
  }

  public hostRoom(hello: Omit<MpHelloMsg, 'type' | 'role' | 'playerId'>): string {
    this.disconnect(false);
    this.hostClosedNotified = false;
    this.hostRetries = 0;
    this.role = 'host';
    this.myHello = { type: 'hello', role: 'host', playerId: this.playerId, ...hello };
    this.attachBeforeUnload();
    return this.openHostWithUniqueCode();
  }

  private openHostWithUniqueCode(): string {
    this.closePeer();
    const code = generateRoomCode(this.usedCodes);
    this.usedCodes.add(code);
    this.roomCode = code;
    this.codeExpiresAt = Date.now() + MP_CODE_TTL_MS;
    this.codeExpired = false;
    this.startExpiryTimer();
    this.callbacks.onCodeUpdated(this.roomCode, this.codeExpiresAt, false);

    this.setStatus('creating', `Generating unique code ${code}...`);
    this.openLocalChannel(code);

    const hostPeerId = `${PEER_PREFIX}${code}`;
    try {
      const peer = new Peer(hostPeerId, {
        config: { iceServers: ICE_SERVERS },
      });
      this.peer = peer;

      peer.on('open', () => {
        this.peerReady = true;
        if (this.role !== 'host') return;
        this.setStatus('waiting', `Code ${code} active for 5 min! Share with friends.`);
        this.callbacks.onCodeUpdated(this.roomCode, this.codeExpiresAt, this.codeExpired);
      });

      peer.on('connection', (conn) => {
        this.bindGuestConnectionOnHost(conn);
      });

      peer.on('error', (err) => {
        const type = (err as { type?: string })?.type ?? '';
        if (type === 'unavailable-id' && this.hostRetries < 6) {
          // Globally taken by another PC — auto-regenerate a unique 6-digit code!
          this.hostRetries += 1;
          this.openHostWithUniqueCode();
          return;
        }
        if (this.connected) return;
        if (type === 'unavailable-id') {
          this.setStatus('error', 'Could not reserve a unique code. Click CREATE ROOM again.');
        } else {
          // Local BroadcastChannel remains active even if cloud signaling is blocked/offline
          this.setStatus('waiting', `Code ${code} ready (Local Tab Mode — signaling unreachable).`);
        }
      });
    } catch {
      this.setStatus('waiting', `Code ${code} ready (Local Tab Mode).`);
    }

    return code;
  }

  public joinRoom(code: string, hello: Omit<MpHelloMsg, 'type' | 'role' | 'playerId'>): void {
    this.disconnect(false);
    this.hostClosedNotified = false;
    const clean = normalizeRoomCode(code);
    if (clean.length !== 6) {
      this.setStatus('error', 'Enter a valid 6-digit numeric code.');
      return;
    }

    this.role = 'guest';
    this.roomCode = clean;
    this.myHello = { type: 'hello', role: 'guest', playerId: this.playerId, ...hello };
    this.attachBeforeUnload();

    this.setStatus('joining', `Connecting to room ${clean}...`);
    this.openLocalChannel(clean);

    // Ping same-browser tabs first for instant local testing
    if (this.bc) {
      this.bc.postMessage({ senderId: this.playerId, payload: this.myHello } satisfies BroadcastEnvelope);
    }

    this.joinTimer = window.setTimeout(() => {
      if (this.connected || this.role !== 'guest') return;
      try {
        const peer = new Peer({
          config: { iceServers: ICE_SERVERS },
        });
        this.peer = peer;

        peer.on('open', () => {
          this.peerReady = true;
          if (this.connected || this.role !== 'guest') return;
          const conn = peer.connect(`${PEER_PREFIX}${clean}`, { reliable: true });
          this.bindHostConnectionOnGuest(conn);

          this.joinTimer = window.setTimeout(() => {
            if (!this.connected && this.role === 'guest') {
              this.setStatus('error', `Room ${clean} not found or expired. Check the 6-digit code.`);
            }
          }, 12000);
        });

        peer.on('error', () => {
          if (!this.connected && this.role === 'guest') {
            this.setStatus('error', `Room ${clean} not found or expired. Ensure Host is open.`);
          }
        });
      } catch {
        this.setStatus('error', 'Could not initialize network connection.');
      }
    }, 220);
  }

  public send(msg: MpMessage): void {
    if (this.role === 'host') {
      this.relayFromHost(msg);
      return;
    }
    if (this.transport === 'webrtc' && this.hostConn && this.hostConn.open) {
      try {
        this.hostConn.send(msg);
      } catch {
        // ignore
      }
      return;
    }
    if (this.bc && (this.transport === 'local' || !this.connected)) {
      this.bc.postMessage({ senderId: this.playerId, payload: msg } satisfies BroadcastEnvelope);
    }
  }

  public closeRoomByHost(message = HOST_CLOSED_DEFAULT_MSG, onDone?: () => void): void {
    if (this.closingTimer !== null) {
      window.clearTimeout(this.closingTimer);
      this.closingTimer = null;
    }
    if (this.role === 'host') {
      const payload: MpHostClosedMsg = { type: 'host-closed', message };
      this.relayFromHost(payload);
      // Give WebRTC data channels a brief moment to flush the close notice before destroying sockets
      this.closingTimer = window.setTimeout(() => {
        this.closingTimer = null;
        this.disconnect(false);
        onDone?.();
      }, 150);
      return;
    }
    this.disconnect(true);
    onDone?.();
  }

  public isPeerReady(): boolean {
    return this.peerReady;
  }

  public disconnect(notifyPeer = false): void {
    if (notifyPeer && this.role === 'guest' && this.connected) {
      try {
        this.send({ type: 'leave', playerId: this.playerId });
      } catch {
        // Ignore send errors during teardown
      }
    }
    if (this.closingTimer !== null) {
      window.clearTimeout(this.closingTimer);
      this.closingTimer = null;
    }
    this.detachBeforeUnload();
    this.clearJoinTimer();
    this.stopExpiryTimer();
    this.closePeer();
    this.closeLocalChannel();
    this.connected = false;
    this.transport = 'none';
    this.role = null;
    this.roomCode = '';
    this.codeExpiresAt = 0;
    this.codeExpired = false;
    this.myHello = null;
  }
}
