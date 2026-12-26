import type { RealtimeChannel } from '@supabase/supabase-js';
import { getSupabaseClient } from './supabaseClient';
import {
  LANE_CENTERS,
  ONLINE_MAX_PLAYERS,
  type OnlineChatMessage,
  type OnlineRacerState,
} from './types';

type OnlineWireMsg =
  | { type: 'join'; racer: OnlineRacerState }
  | { type: 'room-reject'; targetId: string; reason: 'full' | 'started' }
  | { type: 'roster'; racers: OnlineRacerState[]; status: 'searching' | 'countdown' | 'racing'; seed: number; countdownSec: number }
  | { type: 'countdown'; sec: number }
  | { type: 'start'; seed: number; racers: OnlineRacerState[] }
  | { type: 'state'; racer: OnlineRacerState; seq?: number; tMs?: number }
  | { type: 'chat'; msg: OnlineChatMessage }
  | { type: 'leave'; id: string };

interface HubPresenceMeta {
  roomId: string;
  count: number;
  open: boolean;
  createdAt: number;
}

type HubBcMsg =
  | { type: 'hub-query'; senderId: string }
  | { type: 'hub-ad'; senderId: string; meta: HubPresenceMeta };

const HUB_CHANNEL_NAME = 'rh-online-hub-v1';
const ROOM_CHANNEL_PREFIX = 'rh-online-room-';
const BC_HUB_CHANNEL = 'apexcut3d-online-hub-v1';
const BC_ROOM_PREFIX = 'apexcut3d-online-room-';

const LOBBY_COUNTDOWN_SEC = 3;
const HUB_DISCOVERY_MS = 450;
const HUB_MAX_WAIT_MS = 2200;
const MAX_SHARD_RETRIES = 5;

function generateShardId(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const buf = new Uint8Array(4);
    crypto.getRandomValues(buf);
    for (let i = 0; i < 4; i++) out += chars[buf[i] % chars.length];
  } else {
    for (let i = 0; i < 4; i++) out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

export interface OnlineRoomCallbacks {
  onChange: () => void;
  onStartRace: (seed: number) => void;
  onRacerState?: (racer: OnlineRacerState, meta: { seq?: number; tMs?: number }) => void;
  onRacerLeft?: (id: string) => void;
}

/**
 * Auto-sharded 10-player Online Room manager.
 *
 * How sharding works (zero database tables required):
 * 1. A lightweight matchmaking hub (`rh-online-hub-v1` + BroadcastChannel for local tabs)
 *    tracks only open, waiting rooms via Supabase Presence.
 * 2. When a player enters Play Online, they pick the fullest open shard (< 10 players)
 *    so rooms fill fast instead of scattering players across empty lobbies.
 * 3. When all existing rooms are full (10/10) or already racing, a fresh 4-char shard
 *    (`rh-online-room-XXXX`) is created automatically.
 * 4. If two players race into the 10th slot simultaneously, the coordinator sends
 *    `room-reject` and the extra player seamlessly hops to the next open/new shard.
 * 5. As soon as a race starts, the room unsubscribes from the hub to save connections.
 */
export class OnlineRoom {
  public readonly selfId = `p-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  public roomId = '';
  public status: 'idle' | 'searching' | 'countdown' | 'racing' | 'finished' = 'idle';
  public statusMessage = 'Finding an open 10-player lobby...';
  public transport: 'webrtc' | 'local' | 'solo' = 'solo';
  public lobbyCountdownSec = LOBBY_COUNTDOWN_SEC;
  public seed = 42001;

  public readonly racers = new Map<string, OnlineRacerState>();
  public readonly chatMessages: OnlineChatMessage[] = [];

  // Hub discovery channels (active ONLY while matchmaking / waiting in lobby)
  private hubChannel: RealtimeChannel | null = null;
  private hubSubscribed = false;
  private hubBc: BroadcastChannel | null = null;
  private discoverTimer: number | null = null;
  private readonly discoveredRooms = new Map<string, HubPresenceMeta>();
  private readonly excludedRoomIds = new Set<string>();
  private shardRetries = 0;
  private roomCreatedAt = 0;
  private isDiscovering = false;
  private lastHubKey = '';

  // Active room shard channels
  private channel: RealtimeChannel | null = null;
  private channelSubscribed = false;
  private bc: BroadcastChannel | null = null;

  private lobbyTimerAccum = 0;
  private stateSendAccum = 0;
  private stateSeq = 0;
  private active = false;
  private localName = 'RACER';
  private localCarId = 'corolla_2005';
  private localPaintHex = '#e11d48';
  private beforeUnloadHandler: (() => void) | null = null;

  constructor(private readonly callbacks: OnlineRoomCallbacks) {}

  public isActive(): boolean {
    return this.active;
  }

  public isCoordinator(): boolean {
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
    this.stateSeq = 0;
    this.roomId = '';
    this.shardRetries = 0;
    this.excludedRoomIds.clear();
    this.discoveredRooms.clear();
    this.lastHubKey = '';
    this.seed = Math.floor(Math.random() * 999999) + 1;
    this.resetSelfRacer();

    this.beforeUnloadHandler = () => {
      this.broadcastLeave();
    };
    window.addEventListener('beforeunload', this.beforeUnloadHandler);

    this.startAutoMatchmaking();
  }

  private resetSelfRacer(): void {
    this.racers.clear();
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
  }

  private clearDiscoverTimer(): void {
    if (this.discoverTimer !== null) {
      window.clearTimeout(this.discoverTimer);
      this.discoverTimer = null;
    }
  }

  private startAutoMatchmaking(): void {
    if (!this.active) return;
    this.closeRoomShard();
    this.clearDiscoverTimer();
    this.discoveredRooms.clear();
    this.isDiscovering = true;
    this.roomId = '';
    this.statusMessage = this.shardRetries > 0
      ? 'Room full — finding another open lobby...'
      : 'Finding an open 10-player lobby...';
    this.callbacks.onChange();

    this.openHubChannels();

    // If cloud is configured and still connecting, wait up to HUB_MAX_WAIT_MS for SUBSCRIBED;
    // once subscribed, finalize after HUB_DISCOVERY_MS so Presence sync settles cleanly.
    const waitMs = getSupabaseClient() && !this.hubSubscribed ? HUB_MAX_WAIT_MS : HUB_DISCOVERY_MS;
    this.discoverTimer = window.setTimeout(() => {
      this.discoverTimer = null;
      if (!this.active || !this.isDiscovering) return;
      this.isDiscovering = false;
      this.joinBestOrCreateShard();
    }, waitMs);
  }

  private openHubChannels(): void {
    // 1. Local BroadcastChannel hub (instant same-browser multi-tab sharding)
    if (!this.hubBc && typeof BroadcastChannel !== 'undefined') {
      this.hubBc = new BroadcastChannel(BC_HUB_CHANNEL);
      this.hubBc.onmessage = (ev: MessageEvent<HubBcMsg>) => {
        const data = ev.data;
        if (!data || data.senderId === this.selfId) return;

        if (data.type === 'hub-query') {
          if (this.shouldAdvertiseRoom()) {
            this.hubBc?.postMessage({
              type: 'hub-ad',
              senderId: this.selfId,
              meta: this.buildHubMeta(),
            } satisfies HubBcMsg);
          }
          return;
        }

        if (data.type === 'hub-ad' && data.meta && this.isDiscovering) {
          this.recordDiscoveredRoom(data.meta);
        }
      };
    }

    if (this.hubBc && this.isDiscovering) {
      try {
        this.hubBc.postMessage({ type: 'hub-query', senderId: this.selfId } satisfies HubBcMsg);
      } catch {
        // ignore closed channel
      }
    }

    // 2. Supabase Realtime Presence hub (worldwide sharding)
    if (this.hubChannel) {
      if (this.hubSubscribed) {
        this.readCloudHubPresence();
      }
      return;
    }

    const sb = getSupabaseClient();
    if (!sb) return;

    const hub = sb.channel(HUB_CHANNEL_NAME, {
      config: {
        presence: { key: this.selfId },
      },
    });
    this.hubChannel = hub;

    hub.on('presence', { event: 'sync' }, () => {
      if (this.hubChannel !== hub) return;
      this.readCloudHubPresence();
    });

    hub.subscribe((status) => {
      if (this.hubChannel !== hub) return;
      if (status === 'SUBSCRIBED') {
        this.hubSubscribed = true;
        this.transport = 'webrtc';
        this.readCloudHubPresence();
        if (this.isDiscovering) {
          // Give Presence sync a short window after SUBSCRIBED, then pick the best shard
          this.clearDiscoverTimer();
          this.discoverTimer = window.setTimeout(() => {
            this.discoverTimer = null;
            if (!this.active || !this.isDiscovering) return;
            this.isDiscovering = false;
            this.joinBestOrCreateShard();
          }, HUB_DISCOVERY_MS);
        } else {
          this.syncHubAdvertisement(true);
        }
      } else if ((status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') && this.transport === 'solo') {
        this.hubSubscribed = false;
        if (this.isDiscovering) {
          this.clearDiscoverTimer();
          this.discoverTimer = window.setTimeout(() => {
            this.discoverTimer = null;
            if (!this.active || !this.isDiscovering) return;
            this.isDiscovering = false;
            this.joinBestOrCreateShard();
          }, HUB_DISCOVERY_MS);
        }
      }
    });
  }

  private readCloudHubPresence(): void {
    if (!this.hubChannel) return;
    const state = this.hubChannel.presenceState() as Record<string, HubPresenceMeta[]>;
    for (const metas of Object.values(state)) {
      for (const meta of metas) {
        if (meta && typeof meta.roomId === 'string') {
          this.recordDiscoveredRoom(meta);
        }
      }
    }
  }

  private recordDiscoveredRoom(meta: HubPresenceMeta): void {
    if (!meta.open || meta.count >= ONLINE_MAX_PLAYERS) return;
    if (this.excludedRoomIds.has(meta.roomId)) return;
    const prev = this.discoveredRooms.get(meta.roomId);
    // Keep freshest / higher count estimate for same room
    if (!prev || meta.count >= prev.count) {
      this.discoveredRooms.set(meta.roomId, meta);
    }
  }

  private pickBestShardId(): string | null {
    // Also grab any very latest cloud presence right before deciding
    if (this.hubChannel && this.hubSubscribed) {
      this.readCloudHubPresence();
    }
    const candidates = Array.from(this.discoveredRooms.values()).filter(
      (r) => r.open && r.count < ONLINE_MAX_PLAYERS && !this.excludedRoomIds.has(r.roomId)
    );
    if (candidates.length === 0) return null;

    // Fill fullest open room first so players always group together cleanly!
    candidates.sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt;
      return a.roomId.localeCompare(b.roomId);
    });
    return candidates[0].roomId;
  }

  private joinBestOrCreateShard(): void {
    const existingId = this.pickBestShardId();
    const isNew = !existingId;
    const chosenId = existingId || this.generateUniqueShardId();
    this.enterRoomShard(chosenId, isNew);
  }

  private generateUniqueShardId(): string {
    for (let i = 0; i < 12; i++) {
      const id = generateShardId();
      if (!this.discoveredRooms.has(id) && !this.excludedRoomIds.has(id)) {
        return id;
      }
    }
    return generateShardId();
  }

  private enterRoomShard(roomId: string, isNewRoom: boolean): void {
    this.closeRoomShard();
    this.roomId = roomId;
    this.roomCreatedAt = Date.now();
    this.lastHubKey = '';
    this.chatMessages.length = 0;
    this.resetSelfRacer();

    this.addSystemChat(
      isNewRoom
        ? `Created Room #${roomId} — waiting for players.`
        : `Joined Room #${roomId} — syncing players...`
    );

    this.openBroadcastChannel(roomId);
    this.openSupabaseChannel(roomId);
    this.syncHubAdvertisement(true);
    this.updateWaitingMessage();
    this.callbacks.onChange();
  }

  private shouldAdvertiseRoom(): boolean {
    return (
      this.active &&
      !this.isDiscovering &&
      Boolean(this.roomId) &&
      this.status === 'searching' &&
      this.racers.size < ONLINE_MAX_PLAYERS &&
      this.isCoordinator()
    );
  }

  private buildHubMeta(): HubPresenceMeta {
    return {
      roomId: this.roomId,
      count: this.racers.size,
      open: this.status === 'searching' && this.racers.size < ONLINE_MAX_PLAYERS,
      createdAt: this.roomCreatedAt || Date.now(),
    };
  }

  private syncHubAdvertisement(force = false): void {
    if (!this.hubChannel || !this.hubSubscribed) return;

    const shouldAd = this.shouldAdvertiseRoom();
    const key = shouldAd ? `${this.roomId}:${this.racers.size}` : 'off';
    if (!force && key === this.lastHubKey) return;
    this.lastHubKey = key;

    if (shouldAd) {
      this.hubChannel.track(this.buildHubMeta()).catch(() => {});
    } else {
      this.hubChannel.untrack().catch(() => {});
    }
  }

  private closeHub(): void {
    this.clearDiscoverTimer();
    this.isDiscovering = false;
    this.hubSubscribed = false;
    this.lastHubKey = '';

    if (this.hubBc) {
      this.hubBc.close();
      this.hubBc = null;
    }
    const hub = this.hubChannel;
    this.hubChannel = null;
    if (hub) {
      const sb = getSupabaseClient();
      if (sb) {
        sb.removeChannel(hub).catch(() => {
          // ignore
        });
      }
    }
  }

  private closeRoomShard(): void {
    if (this.bc) {
      this.bc.close();
      this.bc = null;
    }
    this.channelSubscribed = false;
    const ch = this.channel;
    this.channel = null;
    if (ch) {
      const sb = getSupabaseClient();
      if (sb) {
        sb.removeChannel(ch).catch(() => {
          // ignore
        });
      }
    }
  }

  private updateWaitingMessage(): void {
    const label = this.roomId ? `Room #${this.roomId}` : 'Lobby';
    const count = this.racers.size;
    if (count < 2) {
      this.statusMessage = `${label}: Waiting for at least 1 friend (${count}/${ONLINE_MAX_PLAYERS})...`;
    } else if (count < ONLINE_MAX_PLAYERS) {
      this.statusMessage = `${label}: ${count}/${ONLINE_MAX_PLAYERS} players ready! Click START RACE or wait.`;
    } else if (this.status === 'countdown') {
      this.statusMessage = `${label}: 10/10 ready! Starting in ${this.lobbyCountdownSec}s...`;
    } else {
      this.statusMessage = `${label}: 10/10 connected! Launching race...`;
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
      if (this.active && this.roomId) {
        this.sendWire({ type: 'state', racer: { ...me, isSelf: false } });
      }
      this.callbacks.onChange();
    }
  }

  private openBroadcastChannel(roomId: string): void {
    if (typeof BroadcastChannel === 'undefined') return;
    this.bc = new BroadcastChannel(`${BC_ROOM_PREFIX}${roomId}`);
    this.bc.onmessage = (ev: MessageEvent<{ senderId: string; msg: OnlineWireMsg }>) => {
      const data = ev.data;
      if (!data || data.senderId === this.selfId || !data.msg) return;
      if (this.transport === 'solo') this.transport = 'local';
      this.handleIncoming(data.msg);
    };

    const me = this.racers.get(this.selfId);
    if (me) {
      this.bc.postMessage({
        senderId: this.selfId,
        msg: { type: 'join', racer: { ...me, isSelf: false } } satisfies OnlineWireMsg,
      });
    }
  }

  private openSupabaseChannel(roomId: string): void {
    const sb = getSupabaseClient();
    if (!sb) return;

    const channel = sb.channel(`${ROOM_CHANNEL_PREFIX}${roomId}`, {
      config: {
        broadcast: { self: false, ack: false },
        presence: { key: this.selfId },
      },
    });
    this.channel = channel;

    channel.on('broadcast', { event: 'online' }, ({ payload }) => {
      if (!payload || typeof payload !== 'object') return;
      const data = payload as { senderId?: string; msg?: OnlineWireMsg };
      if (!data.msg || data.senderId === this.selfId) return;
      this.transport = 'webrtc';
      this.handleIncoming(data.msg);
    });

    channel.on('presence', { event: 'leave' }, ({ key }) => {
      if (this.channel !== channel) return;
      if (key && key !== this.selfId) {
        this.removeRacerById(key);
      }
    });

    channel.subscribe((status) => {
      if (this.channel !== channel) return;
      if (status === 'SUBSCRIBED') {
        this.channelSubscribed = true;
        this.transport = 'webrtc';
        channel.track({ racerId: this.selfId }).catch(() => {});
        const me = this.racers.get(this.selfId);
        if (me) {
          this.sendWire({ type: 'join', racer: { ...me, isSelf: false } });
        }
        this.syncHubAdvertisement(true);
        this.updateWaitingMessage();
        this.callbacks.onChange();
      } else if ((status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') && this.transport === 'solo') {
        this.channelSubscribed = false;
        this.statusMessage = `Online cloud unavailable. Waiting in Room #${roomId} (${this.racers.size}/${ONLINE_MAX_PLAYERS}).`;
        this.callbacks.onChange();
      }
    });
  }

  private sendWire(msg: OnlineWireMsg): void {
    if (this.channel && this.channelSubscribed) {
      this.channel
        .send({
          type: 'broadcast',
          event: 'online',
          payload: { senderId: this.selfId, msg },
        })
        .catch(() => {
          // ignore transient send errors
        });
    }
    if (this.bc) {
      try {
        this.bc.postMessage({ senderId: this.selfId, msg });
      } catch {
        // ignore closed channel
      }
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
      this.status = 'searching';
      this.lobbyCountdownSec = LOBBY_COUNTDOWN_SEC;
      this.lobbyTimerAccum = 0;
      this.addSystemChat(`Player left. Waiting for ${ONLINE_MAX_PLAYERS} players (${this.racers.size}/${ONLINE_MAX_PLAYERS}).`);
    }
    this.syncHubAdvertisement();
    this.updateWaitingMessage();
  }

  private handleIncoming(msg: OnlineWireMsg): void {
    if (!this.active) return;

    if (msg.type === 'room-reject') {
      if (msg.targetId !== this.selfId) return;
      if (this.status !== 'searching') return;
      if (this.roomId) this.excludedRoomIds.add(this.roomId);
      if (this.shardRetries < MAX_SHARD_RETRIES) {
        this.shardRetries += 1;
        this.startAutoMatchmaking();
      } else {
        this.shardRetries = 0;
        this.enterRoomShard(this.generateUniqueShardId(), true);
      }
      return;
    }

    if (msg.type === 'join') {
      if (msg.racer.id === this.selfId) return;
      const alreadyInRoom = this.racers.has(msg.racer.id);

      // Reject late / overflow joiners so they automatically hop into a fresh shard!
      if (!alreadyInRoom && (this.status === 'racing' || this.status === 'finished')) {
        if (this.isCoordinator()) {
          this.sendWire({ type: 'room-reject', targetId: msg.racer.id, reason: 'started' });
        }
        return;
      }
      if (!alreadyInRoom && this.racers.size >= ONLINE_MAX_PLAYERS) {
        if (this.isCoordinator()) {
          this.sendWire({ type: 'room-reject', targetId: msg.racer.id, reason: 'full' });
        }
        return;
      }

      this.racers.set(msg.racer.id, { ...msg.racer, isSelf: false });
      if (!alreadyInRoom) {
        this.addSystemChat(`${msg.racer.name} joined (${this.racers.size}/${ONLINE_MAX_PLAYERS})!`);
      }
      // Reply with our own presence state so newly joined player sees everyone instantly
      if (this.status === 'searching' || this.status === 'countdown') {
        const me = this.racers.get(this.selfId);
        if (me) {
          this.sendWire({ type: 'state', racer: { ...me, isSelf: false } });
        }
      }
      this.checkLobbyReadyState();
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
        this.syncHubAdvertisement();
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
      this.closeHub(); // Free hub connection once race starts!
      this.addSystemChat('20 KM Race started! Good luck!');
      this.callbacks.onStartRace(this.seed);
      return;
    }

    if (msg.type === 'state') {
      if (msg.racer.id === this.selfId) return;
      const existed = this.racers.has(msg.racer.id);
      if (!existed && (this.status === 'racing' || this.status === 'finished')) return;
      if (!existed && this.racers.size >= ONLINE_MAX_PLAYERS) return;
      this.racers.set(msg.racer.id, { ...msg.racer, isSelf: false });
      this.callbacks.onRacerState?.(msg.racer, { seq: msg.seq, tMs: msg.tMs });
      if (!existed && (this.status === 'searching' || this.status === 'countdown')) {
        this.addSystemChat(`${msg.racer.name} joined (${this.racers.size}/${ONLINE_MAX_PLAYERS})!`);
        this.checkLobbyReadyState();
        this.callbacks.onChange();
      }
      return;
    }

    if (msg.type === 'chat') {
      if (this.chatMessages.some((c) => c.id === msg.msg.id)) return;
      this.pushChat(msg.msg);
      this.callbacks.onChange();
      return;
    }

    if (msg.type === 'leave') {
      this.removeRacerById(msg.id);
    }
  }

  private removeRacerById(id: string): void {
    const r = this.racers.get(id);
    if (!r) return;
    this.racers.delete(id);
    this.callbacks.onRacerLeft?.(id);
    this.addSystemChat(`${r.name} left — removed from scoreboard.`);
    this.checkLobbyReadyState();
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
    this.closeHub(); // Free hub connection once race starts!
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

    // Adaptive broadcast rate: ~20 Hz for 2–4 players, ~12 Hz for 5–10 players
    const sendInterval = this.racers.size <= 4 ? 0.05 : 0.083;
    this.stateSendAccum += rawDt;
    if (this.stateSendAccum >= sendInterval && me) {
      this.stateSendAccum = 0;
      this.stateSeq += 1;
      this.sendWire({
        type: 'state',
        racer: { ...me, isSelf: false },
        seq: this.stateSeq,
        tMs: performance.now(),
      });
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
    this.closeHub();
    this.closeRoomShard();
    this.active = false;
    this.roomId = '';
    this.status = 'idle';
    this.transport = 'solo';
    this.excludedRoomIds.clear();
    this.discoveredRooms.clear();
    this.racers.clear();
    this.chatMessages.length = 0;
  }
}
