import type { RealtimeChannel } from '@supabase/supabase-js';
import { getSupabaseClient } from './supabaseClient';
import type { TrafficSnapshotTuple } from './trafficSystem';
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
  seq?: number;
  tMs?: number;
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

export interface MpBumpMsg {
  type: 'bump';
  fromId: string;
  targetId: string;
  pushVx: number;
  pushDist: number;
  speedDelta: number;
}

export interface MpTrafficSnapshotMsg {
  type: 'traffic';
  seq: number;
  cars: TrafficSnapshotTuple[];
}

export interface MpTrafficYieldMsg {
  type: 'traffic-yield';
  carId: number;
  targetLane: number;
}

export interface MpTrafficLaunchMsg {
  type: 'traffic-launch';
  carId: number;
  playerSpeedMps: number;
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

export interface MpRtcOfferMsg {
  type: 'rtc-offer';
  fromId: string;
  targetId: string;
  sdp: RTCSessionDescriptionInit;
}

export interface MpRtcAnswerMsg {
  type: 'rtc-answer';
  fromId: string;
  targetId: string;
  sdp: RTCSessionDescriptionInit;
}

export interface MpRtcIceMsg {
  type: 'rtc-ice';
  fromId: string;
  targetId: string;
  candidate: RTCIceCandidateInit;
}

export interface MpVoiceStateMsg {
  type: 'voice-state';
  playerId: string;
  enabled: boolean;
  speaking: boolean;
}

export type MpMessage =
  | MpHelloMsg
  | MpRosterMsg
  | MpConfigMsg
  | MpStartMsg
  | MpStateMsg
  | MpRematchMsg
  | MpBumpMsg
  | MpTrafficSnapshotMsg
  | MpTrafficYieldMsg
  | MpTrafficLaunchMsg
  | MpLeaveMsg
  | MpHostClosedMsg
  | MpErrorMsg
  | MpRtcOfferMsg
  | MpRtcAnswerMsg
  | MpRtcIceMsg
  | MpVoiceStateMsg;

interface BroadcastEnvelope {
  senderId: string;
  targetId?: string;
  payload: MpMessage;
}

interface PresenceMeta {
  playerId?: string;
  role?: MpRole;
}

export interface MpCallbacks {
  onStatus: (status: MpConnStatus, message: string, transport: 'webrtc' | 'local' | 'none') => void;
  onMessage: (msg: MpMessage, fromPeerId?: string) => void;
  onHostClosed: (message: string) => void;
  onPlayerDisconnected: (playerId: string) => void;
  onCodeUpdated: (roomCode: string, expiresAt: number, expired: boolean) => void;
  getRosterSnapshot: () => { players: MpPlayerState[]; config: MpMatchConfig; started: boolean };
}

const CHANNEL_PREFIX = 'rh-friends-';
const BC_PREFIX = 'apexcut3d-friends-';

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

  private channel: RealtimeChannel | null = null;
  private channelSubscribed = false;
  private readonly knownGuestIds = new Set<string>();
  private readonly usedCodes = new Set<string>();
  private bc: BroadcastChannel | null = null;
  private joinTimer: number | null = null;
  private retryTimer: number | null = null;
  private expiryTimer: number | null = null;
  private closingTimer: number | null = null;
  private beforeUnloadHandler: (() => void) | null = null;
  private connected = false;
  private myHello: MpHelloMsg | null = null;
  private hostRetries = 0;
  private hostClosedNotified = false;
  private hostPeerIdSeen: string | null = null;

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
            this.knownGuestIds.size > 0 || this.connected ? 'connected' : 'waiting',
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
        this.emitEnvelope({
          senderId: this.playerId,
          payload: { type: 'host-closed', message: HOST_CLOSED_DEFAULT_MSG },
        });
      } else if (this.connected) {
        this.emitEnvelope({
          senderId: this.playerId,
          payload: { type: 'leave', playerId: this.playerId },
        });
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

  private emitEnvelope(env: BroadcastEnvelope): void {
    if (this.channel && this.channelSubscribed) {
      this.channel
        .send({
          type: 'broadcast',
          event: 'mp',
          payload: env,
        })
        .catch(() => {
          // Ignore transient send failures
        });
    }
    if (this.bc) {
      try {
        this.bc.postMessage(env);
      } catch {
        // Ignore closed channel
      }
    }
  }

  private openLocalChannel(code: string): void {
    this.closeLocalChannel();
    if (typeof BroadcastChannel === 'undefined') return;
    this.bc = new BroadcastChannel(`${BC_PREFIX}${code}`);
    this.bc.onmessage = (ev: MessageEvent<BroadcastEnvelope>) => {
      const env = ev.data;
      if (!env || env.senderId === this.playerId || !env.payload) return;
      if (env.targetId && env.targetId !== this.playerId) return;
      this.handleEnvelope(env, 'local');
    };
  }

  private closeLocalChannel(): void {
    if (this.bc) {
      this.bc.close();
      this.bc = null;
    }
  }

  private closeRealtimeChannel(): void {
    this.channelSubscribed = false;
    const ch = this.channel;
    this.channel = null;
    if (ch) {
      const sb = getSupabaseClient();
      if (sb) {
        sb.removeChannel(ch).catch(() => {
          // ignore teardown errors
        });
      }
    }
  }

  private clearJoinTimers(): void {
    if (this.joinTimer !== null) {
      window.clearTimeout(this.joinTimer);
      this.joinTimer = null;
    }
    if (this.retryTimer !== null) {
      window.clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
  }

  private triggerHostClosed(message: string): void {
    if (this.hostClosedNotified) return;
    this.hostClosedNotified = true;
    const msg = message || HOST_CLOSED_DEFAULT_MSG;
    this.disconnect(false);
    this.callbacks.onHostClosed(msg);
  }

  private handleGuestLeft(guestId: string): void {
    if (!this.knownGuestIds.delete(guestId)) return;
    this.callbacks.onPlayerDisconnected(guestId);
    this.emitEnvelope({
      senderId: this.playerId,
      payload: { type: 'leave', playerId: guestId },
    });
    const snap = this.callbacks.getRosterSnapshot();
    const otherCount = snap.players.filter((p) => !p.isSelf).length;
    if (otherCount === 0) {
      this.connected = false;
      this.setStatus(
        'waiting',
        this.isCodeExpired()
          ? `Code ${this.roomCode} expired. Click NEW CODE.`
          : `Room ${this.roomCode} ready! Share 6-digit code with friends.`
      );
    } else {
      this.setStatus('connected', `${snap.players.length} players ready (Online Cloud)`);
    }
  }

  private handleEnvelope(env: BroadcastEnvelope, source: 'cloud' | 'local'): void {
    const msg = env.payload;
    if (!msg || typeof msg !== 'object') return;
    if (env.senderId === this.playerId) return;
    if (env.targetId && env.targetId !== this.playerId) return;

    if (msg.type === 'host-closed') {
      if (this.role === 'guest') {
        this.triggerHostClosed(msg.message || HOST_CLOSED_DEFAULT_MSG);
      }
      return;
    }

    // ---- HOST HANDLING ----
    if (this.role === 'host') {
      if (msg.type === 'hello') {
        if (this.isCodeExpired()) {
          this.emitEnvelope({
            senderId: this.playerId,
            targetId: msg.playerId,
            payload: {
              type: 'error',
              reason: 'expired',
              message: 'Join code expired (5 min limit). Ask the host for a new code.',
            },
          });
          return;
        }
        const snap = this.callbacks.getRosterSnapshot();
        if (snap.started && !this.knownGuestIds.has(msg.playerId)) {
          this.emitEnvelope({
            senderId: this.playerId,
            targetId: msg.playerId,
            payload: {
              type: 'error',
              reason: 'started',
              message: 'Race already started. Wait for the next round.',
            },
          });
          return;
        }
        if (snap.players.length >= MP_MAX_PLAYERS && !this.knownGuestIds.has(msg.playerId)) {
          this.emitEnvelope({
            senderId: this.playerId,
            targetId: msg.playerId,
            payload: {
              type: 'error',
              reason: 'full',
              message: `Room is full (${MP_MAX_PLAYERS}/${MP_MAX_PLAYERS}).`,
            },
          });
          return;
        }

        if (source === 'cloud') {
          this.transport = 'webrtc';
        } else if (this.transport === 'none') {
          this.transport = 'local';
        }
        this.connected = true;
        this.knownGuestIds.add(msg.playerId);
        this.callbacks.onMessage(msg, env.senderId);

        const updated = this.callbacks.getRosterSnapshot();
        this.emitEnvelope({
          senderId: this.playerId,
          payload: {
            type: 'roster',
            players: updated.players.map((p) => ({ ...p, isSelf: false })),
            config: updated.config,
            codeExpiresAt: this.codeExpiresAt,
            started: updated.started,
          },
        });
        this.setStatus(
          'connected',
          `${updated.players.length} players ready (${this.transport === 'webrtc' ? 'Online Cloud' : 'Local Tabs'})`
        );
        return;
      }

      if (msg.type === 'leave') {
        this.handleGuestLeft(msg.playerId);
        return;
      }

      if (msg.type === 'state') {
        this.knownGuestIds.add(msg.playerId);
      }
      this.callbacks.onMessage(msg, env.senderId);
      return;
    }

    // ---- GUEST HANDLING ----
    if (msg.type === 'error') {
      this.clearJoinTimers();
      this.connected = false;
      this.setStatus('error', msg.message);
      return;
    }

    if (msg.type === 'roster') {
      this.hostPeerIdSeen = env.senderId;
      this.clearJoinTimers();
      if (source === 'cloud') {
        this.transport = 'webrtc';
      } else if (this.transport === 'none') {
        this.transport = 'local';
      }
      this.connected = true;
      this.codeExpiresAt = msg.codeExpiresAt;
      this.codeExpired = Date.now() >= msg.codeExpiresAt;
      this.startExpiryTimer();
      this.callbacks.onCodeUpdated(this.roomCode, this.codeExpiresAt, this.codeExpired);
      this.setStatus(
        'connected',
        `Connected to Host (${this.transport === 'webrtc' ? 'Online Cloud' : 'Local Tabs'})`
      );
      this.callbacks.onMessage(msg, env.senderId);
      return;
    }

    if (msg.type === 'start' || msg.type === 'config') {
      if (!this.connected) {
        this.hostPeerIdSeen = env.senderId;
        this.clearJoinTimers();
        this.transport = source === 'cloud' ? 'webrtc' : 'local';
        this.connected = true;
        this.setStatus('connected', `Connected to Host (${source === 'cloud' ? 'Online Cloud' : 'Local Tabs'})`);
      }
      this.callbacks.onMessage(msg, env.senderId);
      return;
    }

    if (msg.type === 'leave') {
      if (this.hostPeerIdSeen && msg.playerId === this.hostPeerIdSeen) {
        this.triggerHostClosed(HOST_CLOSED_DEFAULT_MSG);
        return;
      }
      this.callbacks.onPlayerDisconnected(msg.playerId);
      return;
    }

    this.callbacks.onMessage(msg, env.senderId);
  }

  private openCloudChannel(code: string, isHost: boolean): boolean {
    const sb = getSupabaseClient();
    if (!sb) return false;

    this.closeRealtimeChannel();
    const channel = sb.channel(`${CHANNEL_PREFIX}${code}`, {
      config: {
        broadcast: { self: false, ack: false },
        presence: { key: this.playerId },
      },
    });
    this.channel = channel;

    channel.on('broadcast', { event: 'mp' }, ({ payload }) => {
      if (!payload || typeof payload !== 'object') return;
      this.handleEnvelope(payload as BroadcastEnvelope, 'cloud');
    });

    channel.on('presence', { event: 'leave' }, ({ key, leftPresences }) => {
      if (this.channel !== channel) return;
      if (isHost) {
        if (key && key !== this.playerId) {
          this.handleGuestLeft(key);
        }
      } else {
        const metas = (leftPresences ?? []) as PresenceMeta[];
        const hostLeft = metas.some((m) => m.role === 'host') || (this.hostPeerIdSeen && key === this.hostPeerIdSeen);
        if (hostLeft && this.connected) {
          this.triggerHostClosed(HOST_CLOSED_DEFAULT_MSG);
        } else if (key && key !== this.playerId) {
          this.callbacks.onPlayerDisconnected(key);
        }
      }
    });

    channel.subscribe((status) => {
      if (this.channel !== channel) return;

      if (status === 'SUBSCRIBED') {
        this.channelSubscribed = true;

        if (isHost) {
          const state = channel.presenceState() as Record<string, PresenceMeta[]>;
          const existingHost = Object.entries(state).some(
            ([pid, metas]) => pid !== this.playerId && metas.some((m) => m.role === 'host')
          );
          if (existingHost && this.hostRetries < 6) {
            this.hostRetries += 1;
            this.openHostWithUniqueCode();
            return;
          }
          channel.track({ playerId: this.playerId, role: 'host' } satisfies PresenceMeta).catch(() => {});
          this.transport = 'webrtc';
          this.setStatus('waiting', `Code ${code} active for 5 min! Share with friends anywhere.`);
          this.callbacks.onCodeUpdated(this.roomCode, this.codeExpiresAt, this.codeExpired);
        } else {
          channel.track({ playerId: this.playerId, role: 'guest' } satisfies PresenceMeta).catch(() => {});
          if (this.myHello) {
            this.emitEnvelope({ senderId: this.playerId, payload: this.myHello });
          }
          // One gentle retry after 2s in case host subscribed just moments later
          this.retryTimer = window.setTimeout(() => {
            if (!this.connected && this.role === 'guest' && this.myHello) {
              this.emitEnvelope({ senderId: this.playerId, payload: this.myHello });
            }
          }, 2000);
        }
        return;
      }

      if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        this.channelSubscribed = false;
        if (!this.connected) {
          if (isHost) {
            this.setStatus('waiting', `Code ${code} ready (Local Tab Mode — cloud unreachable).`);
          } else {
            this.clearJoinTimers();
            this.setStatus('error', 'Could not reach Supabase Realtime. Check your internet connection.');
          }
        }
      }
    });

    return true;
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
    this.closeRealtimeChannel();
    const code = generateRoomCode(this.usedCodes);
    this.usedCodes.add(code);
    this.roomCode = code;
    this.codeExpiresAt = Date.now() + MP_CODE_TTL_MS;
    this.codeExpired = false;
    this.startExpiryTimer();
    this.callbacks.onCodeUpdated(this.roomCode, this.codeExpiresAt, false);

    this.setStatus('creating', `Generating unique code ${code}...`);
    this.openLocalChannel(code);

    const startedCloud = this.openCloudChannel(code, true);
    if (!startedCloud) {
      this.setStatus('waiting', `Code ${code} ready (Local Tab Mode).`);
    }

    return code;
  }

  public joinRoom(code: string, hello: Omit<MpHelloMsg, 'type' | 'role' | 'playerId'>): void {
    const clean = normalizeRoomCode(code);
    if (this.role === 'host' && this.roomCode && clean === this.roomCode) {
      // Keep the host's active room & connected friends untouched!
      this.setStatus('error', `You are hosting room ${this.roomCode}. You cannot join your own code.`);
      return;
    }
    this.disconnect(false);
    this.hostClosedNotified = false;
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

    // Ping same-browser tabs immediately for instant local testing
    if (this.bc) {
      try {
        this.bc.postMessage({ senderId: this.playerId, payload: this.myHello } satisfies BroadcastEnvelope);
      } catch {
        // ignore
      }
    }

    const startedCloud = this.openCloudChannel(clean, false);
    this.joinTimer = window.setTimeout(() => {
      if (!this.connected && this.role === 'guest') {
        this.setStatus(
          'error',
          startedCloud
            ? `Room ${clean} not found or expired. Make sure your friend has created the room.`
            : 'Online cloud unavailable. Only same-browser tabs can connect right now.'
        );
      }
    }, 10000);
  }

  public send(msg: MpMessage): void {
    this.emitEnvelope({ senderId: this.playerId, payload: msg });
  }

  public sendTo(targetId: string, msg: MpMessage): void {
    this.emitEnvelope({ senderId: this.playerId, targetId, payload: msg });
  }

  public closeRoomByHost(message = HOST_CLOSED_DEFAULT_MSG, onDone?: () => void): void {
    if (this.closingTimer !== null) {
      window.clearTimeout(this.closingTimer);
      this.closingTimer = null;
    }
    if (this.role === 'host') {
      const payload: MpHostClosedMsg = { type: 'host-closed', message };
      this.emitEnvelope({ senderId: this.playerId, payload });
      this.closingTimer = window.setTimeout(() => {
        this.closingTimer = null;
        this.disconnect(false);
        onDone?.();
      }, 160);
      return;
    }
    this.disconnect(true);
    onDone?.();
  }

  public isPeerReady(): boolean {
    return this.channelSubscribed;
  }

  public disconnect(notifyPeer = false): void {
    if (notifyPeer && this.role === 'guest' && this.connected) {
      try {
        this.emitEnvelope({
          senderId: this.playerId,
          payload: { type: 'leave', playerId: this.playerId },
        });
      } catch {
        // Ignore send errors during teardown
      }
    }
    if (this.closingTimer !== null) {
      window.clearTimeout(this.closingTimer);
      this.closingTimer = null;
    }
    this.detachBeforeUnload();
    this.clearJoinTimers();
    this.stopExpiryTimer();
    this.closeRealtimeChannel();
    this.closeLocalChannel();
    this.knownGuestIds.clear();
    this.hostPeerIdSeen = null;
    this.connected = false;
    this.transport = 'none';
    this.role = null;
    this.roomCode = '';
    this.codeExpiresAt = 0;
    this.codeExpired = false;
    this.myHello = null;
  }
}
