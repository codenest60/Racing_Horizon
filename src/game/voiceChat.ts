/**
 * Peer-to-peer WebRTC voice chat for Play with Friends.
 * Uses the existing MultiplayerClient (Supabase Realtime / BroadcastChannel) for signaling —
 * zero extra servers or audio dependencies required.
 */

export type VoiceSignalPayload =
  | { type: 'rtc-offer'; fromId: string; targetId: string; sdp: RTCSessionDescriptionInit }
  | { type: 'rtc-answer'; fromId: string; targetId: string; sdp: RTCSessionDescriptionInit }
  | { type: 'rtc-ice'; fromId: string; targetId: string; candidate: RTCIceCandidateInit }
  | { type: 'voice-state'; playerId: string; enabled: boolean; speaking: boolean };

export interface VoiceChatCallbacks {
  sendTo: (targetId: string, msg: VoiceSignalPayload) => void;
  broadcast: (msg: VoiceSignalPayload) => void;
  onChange: () => void;
}

interface PeerEntry {
  id: string;
  pc: RTCPeerConnection;
  audioEl: HTMLAudioElement;
  sender: RTCRtpSender | null;
  pendingIce: RTCIceCandidateInit[];
  remoteSpeaking: boolean;
  remoteEnabled: boolean;
  makingOffer: boolean;
}

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],
};

export class VoiceChat {
  private localId = '';
  private localStream: MediaStream | null = null;
  private micEnabled = false;
  private micError = '';
  private localSpeaking = false;
  private peers = new Map<string, PeerEntry>();
  private audioCtx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private sampleBuf: Uint8Array<ArrayBuffer> | null = null;
  private meterTimer: number | null = null;
  private audioHost: HTMLDivElement | null = null;

  constructor(private readonly callbacks: VoiceChatCallbacks) {}

  public isMicEnabled(): boolean {
    return this.micEnabled;
  }

  public getError(): string {
    return this.micError;
  }

  public getSpeakingIds(): string[] {
    const out: string[] = [];
    if (this.micEnabled && this.localSpeaking && this.localId) {
      out.push(this.localId);
    }
    for (const p of this.peers.values()) {
      if (p.remoteEnabled && p.remoteSpeaking) {
        out.push(p.id);
      }
    }
    return out;
  }

  public startSession(localId: string): void {
    if (this.localId && this.localId !== localId) {
      this.stopSession();
    }
    this.localId = localId;
    this.micError = '';
    if (!this.audioHost && typeof document !== 'undefined') {
      const div = document.createElement('div');
      div.style.display = 'none';
      div.setAttribute('data-voice-chat', '1');
      document.body.appendChild(div);
      this.audioHost = div;
    }
  }

  public syncPeers(remoteIds: string[]): void {
    if (!this.localId) return;
    const keep = new Set(remoteIds.filter((id) => id && id !== this.localId));

    // Remove peers who left
    for (const [id] of this.peers) {
      if (!keep.has(id)) {
        this.removePeer(id);
      }
    }

    // Add newly discovered peers (capped by room size)
    for (const id of keep) {
      if (!this.peers.has(id)) {
        this.ensurePeer(id, this.localId < id);
      }
    }
  }

  public removePeer(peerId: string): void {
    const entry = this.peers.get(peerId);
    if (!entry) return;
    this.peers.delete(peerId);
    try {
      entry.pc.onicecandidate = null;
      entry.pc.ontrack = null;
      entry.pc.onnegotiationneeded = null;
      entry.pc.close();
    } catch {
      // Ignore close errors
    }
    entry.audioEl.srcObject = null;
    entry.audioEl.remove();
    this.callbacks.onChange();
  }

  public async toggleMic(): Promise<boolean> {
    if (!this.localId) return false;
    this.micError = '';

    if (this.micEnabled) {
      this.setLocalMicTrackEnabled(false);
      this.micEnabled = false;
      this.localSpeaking = false;
      this.broadcastVoiceState();
      this.callbacks.onChange();
      return false;
    }

    // Request mic permission only on explicit user click / V key
    if (!this.localStream) {
      if (!navigator.mediaDevices?.getUserMedia) {
        this.micError = 'Mic not supported in this browser';
        this.callbacks.onChange();
        return false;
      }
      try {
        this.localStream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
          video: false,
        });
        this.attachLocalAnalyser(this.localStream);
      } catch (err) {
        const name = (err as { name?: string })?.name || '';
        this.micError =
          name === 'NotAllowedError' || name === 'PermissionDeniedError'
            ? 'Mic permission denied'
            : 'No microphone found';
        this.callbacks.onChange();
        return false;
      }
    }

    const track = this.localStream.getAudioTracks()[0] ?? null;
    if (!track) {
      this.micError = 'No audio track available';
      this.callbacks.onChange();
      return false;
    }

    track.enabled = true;
    this.micEnabled = true;

    // Attach / replace track on every active peer connection
    for (const entry of this.peers.values()) {
      await this.attachTrackToPeer(entry, track);
    }

    this.broadcastVoiceState();
    this.callbacks.onChange();
    return true;
  }

  public async handleSignal(msg: VoiceSignalPayload): Promise<void> {
    if (!this.localId) return;

    if (msg.type === 'voice-state') {
      const entry = this.peers.get(msg.playerId);
      if (entry) {
        const changed = entry.remoteEnabled !== msg.enabled || entry.remoteSpeaking !== msg.speaking;
        entry.remoteEnabled = msg.enabled;
        entry.remoteSpeaking = msg.enabled && msg.speaking;
        if (changed) this.callbacks.onChange();
      }
      return;
    }

    if (msg.targetId !== this.localId) return;

    const peerId = msg.fromId;
    if (!peerId || peerId === this.localId) return;

    const entry = this.ensurePeer(peerId, false);

    if (msg.type === 'rtc-offer') {
      try {
        const polite = this.localId > peerId;
        const collision = entry.makingOffer || entry.pc.signalingState !== 'stable';
        if (collision && !polite) return;

        await entry.pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
        await this.flushPendingIce(entry);

        // Ensure our local track is attached if mic is already enabled
        const track = this.micEnabled ? this.localStream?.getAudioTracks()[0] ?? null : null;
        if (track) await this.attachTrackToPeer(entry, track, false);

        const answer = await entry.pc.createAnswer();
        await entry.pc.setLocalDescription(answer);
        if (entry.pc.localDescription) {
          this.callbacks.sendTo(peerId, {
            type: 'rtc-answer',
            fromId: this.localId,
            targetId: peerId,
            sdp: entry.pc.localDescription.toJSON(),
          });
        }
      } catch {
        // Non-fatal WebRTC negotiation hiccup
      }
      return;
    }

    if (msg.type === 'rtc-answer') {
      try {
        if (entry.pc.signalingState === 'have-local-offer') {
          await entry.pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
          await this.flushPendingIce(entry);
        }
      } catch {
        // Non-fatal
      }
      return;
    }

    if (msg.type === 'rtc-ice') {
      if (entry.pc.remoteDescription) {
        try {
          await entry.pc.addIceCandidate(new RTCIceCandidate(msg.candidate));
        } catch {
          // Ignore stale ICE candidates
        }
      } else {
        entry.pendingIce.push(msg.candidate);
      }
    }
  }

  public stopSession(): void {
    if (this.meterTimer !== null) {
      window.clearInterval(this.meterTimer);
      this.meterTimer = null;
    }
    if (this.localStream) {
      for (const t of this.localStream.getTracks()) t.stop();
      this.localStream = null;
    }
    if (this.audioCtx) {
      this.audioCtx.close().catch(() => {});
      this.audioCtx = null;
      this.analyser = null;
      this.sampleBuf = null;
    }
    for (const id of [...this.peers.keys()]) {
      this.removePeer(id);
    }
    if (this.audioHost) {
      this.audioHost.remove();
      this.audioHost = null;
    }
    this.micEnabled = false;
    this.localSpeaking = false;
    this.micError = '';
    this.localId = '';
  }

  private setLocalMicTrackEnabled(enabled: boolean): void {
    if (!this.localStream) return;
    for (const t of this.localStream.getAudioTracks()) {
      t.enabled = enabled;
    }
  }

  private broadcastVoiceState(): void {
    if (!this.localId) return;
    this.callbacks.broadcast({
      type: 'voice-state',
      playerId: this.localId,
      enabled: this.micEnabled,
      speaking: this.micEnabled && this.localSpeaking,
    });
  }

  private attachLocalAnalyser(stream: MediaStream): void {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    try {
      this.audioCtx = new AudioCtx();
      const src = this.audioCtx.createMediaStreamSource(stream);
      const analyser = this.audioCtx.createAnalyser();
      analyser.fftSize = 256;
      src.connect(analyser);
      this.analyser = analyser;
      this.sampleBuf = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
      if (this.meterTimer !== null) window.clearInterval(this.meterTimer);
      this.meterTimer = window.setInterval(() => this.pollSpeaking(), 120);
    } catch {
      // Speaking meter optional; voice still works
    }
  }

  private pollSpeaking(): void {
    if (!this.micEnabled || !this.analyser || !this.sampleBuf) {
      if (this.localSpeaking) {
        this.localSpeaking = false;
        this.broadcastVoiceState();
        this.callbacks.onChange();
      }
      return;
    }
    this.analyser.getByteTimeDomainData(this.sampleBuf);
    let sumSq = 0;
    for (let i = 0; i < this.sampleBuf.length; i++) {
      const v = (this.sampleBuf[i] - 128) / 128;
      sumSq += v * v;
    }
    const rms = Math.sqrt(sumSq / this.sampleBuf.length);
    const speaking = rms > 0.032;
    if (speaking !== this.localSpeaking) {
      this.localSpeaking = speaking;
      this.broadcastVoiceState();
      this.callbacks.onChange();
    }
  }

  private ensurePeer(peerId: string, initiate: boolean): PeerEntry {
    const existing = this.peers.get(peerId);
    if (existing) return existing;

    const pc = new RTCPeerConnection(RTC_CONFIG);
    const audioEl = document.createElement('audio');
    audioEl.autoplay = true;
    audioEl.setAttribute('playsinline', 'true');
    audioEl.volume = 1.0;
    this.audioHost?.appendChild(audioEl);

    const entry: PeerEntry = {
      id: peerId,
      pc,
      audioEl,
      sender: null,
      pendingIce: [],
      remoteSpeaking: false,
      remoteEnabled: false,
      makingOffer: false,
    };
    this.peers.set(peerId, entry);

    // Always allow receiving remote audio even before user enables their own mic!
    const localTrack = this.micEnabled ? this.localStream?.getAudioTracks()[0] ?? null : null;
    if (localTrack && this.localStream) {
      entry.sender = pc.addTrack(localTrack, this.localStream);
    } else {
      try {
        pc.addTransceiver('audio', { direction: 'recvonly' });
      } catch {
        // Fallback ignored on older browsers
      }
    }

    pc.onicecandidate = (e) => {
      if (e.candidate && this.localId) {
        this.callbacks.sendTo(peerId, {
          type: 'rtc-ice',
          fromId: this.localId,
          targetId: peerId,
          candidate: e.candidate.toJSON(),
        });
      }
    };

    pc.ontrack = (e) => {
      const stream = e.streams[0] ?? new MediaStream([e.track]);
      if (audioEl.srcObject !== stream) {
        audioEl.srcObject = stream;
        audioEl.play().catch(() => {
          // Will play on next user interaction if autoplay blocked
        });
      }
    };

    if (initiate) {
      void this.createAndSendOffer(entry);
    }

    return entry;
  }

  private async attachTrackToPeer(entry: PeerEntry, track: MediaStreamTrack, renegotiate = true): Promise<void> {
    if (!this.localStream) return;
    try {
      if (entry.sender) {
        await entry.sender.replaceTrack(track);
        return;
      }
      // Upgrade recvonly transceiver if present, otherwise addTrack
      const trans = entry.pc.getTransceivers().find((t) => t.receiver.track.kind === 'audio');
      if (trans) {
        trans.direction = 'sendrecv';
        await trans.sender.replaceTrack(track);
        entry.sender = trans.sender;
      } else {
        entry.sender = entry.pc.addTrack(track, this.localStream);
      }
      if (renegotiate && entry.pc.signalingState === 'stable') {
        await this.createAndSendOffer(entry);
      }
    } catch {
      // Non-fatal
    }
  }

  private async createAndSendOffer(entry: PeerEntry): Promise<void> {
    if (!this.localId || entry.makingOffer) return;
    try {
      entry.makingOffer = true;
      const offer = await entry.pc.createOffer();
      if (entry.pc.signalingState !== 'stable') return;
      await entry.pc.setLocalDescription(offer);
      if (entry.pc.localDescription) {
        this.callbacks.sendTo(entry.id, {
          type: 'rtc-offer',
          fromId: this.localId,
          targetId: entry.id,
          sdp: entry.pc.localDescription.toJSON(),
        });
      }
    } catch {
      // Non-fatal
    } finally {
      entry.makingOffer = false;
    }
  }

  private async flushPendingIce(entry: PeerEntry): Promise<void> {
    while (entry.pendingIce.length > 0) {
      const c = entry.pendingIce.shift()!;
      try {
        await entry.pc.addIceCandidate(new RTCIceCandidate(c));
      } catch {
        // Ignore stale ICE candidates
      }
    }
  }
}
