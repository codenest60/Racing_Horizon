export interface RivalSnapshot {
  /** Sender monotonic timestamp (performance.now()) if available, else local receive time */
  remoteMs: number;
  /** Local receive time (performance.now()) */
  recvMs: number;
  /** Monotonic packet sequence number for dropping out-of-order packets */
  seq: number;
  x: number;
  distanceM: number;
  speedMps: number;
}

export interface SmoothedRivalPose {
  x: number;
  distanceM: number;
  speedMps: number;
  vx: number;
  yaw: number;
  roll: number;
}

interface RivalTrack {
  snaps: RivalSnapshot[];
  lastSeq: number;
  /** Estimated (localNow - remoteNow) tracking minimum RTT samples so lag spikes don't skew time */
  clockOffsetMs: number;
  hasClockOffset: boolean;
  /** Observed packet arrival interval EMA (ms) for adaptive interpolation buffer */
  intervalEmaMs: number;
  lastRecvMs: number;
  /** Rendered pose smoothed frame-by-frame to eliminate rare jitter transitions */
  outX: number;
  outDist: number;
  outSpeedMps: number;
  outYaw: number;
  outRoll: number;
  initialized: boolean;
}

const MAX_SNAPS = 12;
const TELEPORT_DIST_M = 35;
const MAX_EXTRAP_SEC = 0.42;

/**
 * Clock-skew-proof buffered snapshot interpolation + gentle dead-reckoning fallback.
 *
 * Why this fixes stuttering:
 * 1. Raw network packets arrive every 50–100ms (with internet jitter).
 * 2. Directly setting position to the latest packet or lerping backward toward a stale
 *    packet causes constant rubber-banding / freeze-then-teleport motion.
 * 3. By rendering ~100–170ms behind real time along the friend's actual received
 *    snapshots (using their monotonic elapsed time mapped into our local clock),
 *    the car moves smoothly at locked 60/120 FPS regardless of jitter or frame rate.
 */
export class RivalSmoother {
  private readonly tracks = new Map<string, RivalTrack>();

  public clear(): void {
    this.tracks.clear();
  }

  public delete(id: string): void {
    this.tracks.delete(id);
  }

  public reset(id: string, x: number, distanceM: number, speedMps = 20): void {
    this.tracks.set(id, {
      snaps: [],
      lastSeq: -1,
      clockOffsetMs: 0,
      hasClockOffset: false,
      intervalEmaMs: 55,
      lastRecvMs: 0,
      outX: x,
      outDist: distanceM,
      outSpeedMps: speedMps,
      outYaw: 0,
      outRoll: 0,
      initialized: true,
    });
  }

  public pushSnapshot(
    id: string,
    data: {
      x: number;
      distanceM: number;
      speedKmh: number;
      seq?: number;
      tMs?: number;
      crashed?: boolean;
    },
    recvMs = performance.now()
  ): void {
    let track = this.tracks.get(id);
    const speedMps = Math.max(0, data.speedKmh / 3.6);
    const seq = typeof data.seq === 'number' && Number.isFinite(data.seq) ? data.seq : -1;

    if (!track) {
      track = {
        snaps: [],
        lastSeq: -1,
        clockOffsetMs: 0,
        hasClockOffset: false,
        intervalEmaMs: 60,
        lastRecvMs: 0,
        outX: data.x,
        outDist: data.distanceM,
        outSpeedMps: speedMps,
        outYaw: 0,
        outRoll: 0,
        initialized: true,
      };
      this.tracks.set(id, track);
    }

    // Drop out-of-order / duplicate packets when sender provides sequence numbers
    if (seq >= 0 && track.lastSeq >= 0 && seq <= track.lastSeq) {
      return;
    }
    if (seq >= 0) {
      track.lastSeq = seq;
    }

    // Track observed arrival interval (clamped to ignore pauses/tab-switches)
    if (track.lastRecvMs > 0) {
      const gap = recvMs - track.lastRecvMs;
      if (gap >= 15 && gap <= 400) {
        track.intervalEmaMs = track.intervalEmaMs * 0.8 + gap * 0.2;
      }
    }
    track.lastRecvMs = recvMs;

    // Map sender monotonic clock into our local clock (fast-drop to minimum delay, slow-rise for drift)
    const hasRemoteClock = typeof data.tMs === 'number' && Number.isFinite(data.tMs);
    let sampleTimeMs: number;
    if (hasRemoteClock) {
      const sampleOffset = recvMs - (data.tMs as number);
      if (!track.hasClockOffset) {
        track.clockOffsetMs = sampleOffset;
        track.hasClockOffset = true;
      } else if (sampleOffset < track.clockOffsetMs) {
        // Better (lower latency) packet — pull offset down quickly
        track.clockOffsetMs = track.clockOffsetMs * 0.65 + sampleOffset * 0.35;
      } else {
        // Slower (jittered) packet — drift up very gently
        track.clockOffsetMs = track.clockOffsetMs * 0.985 + sampleOffset * 0.015;
      }
      sampleTimeMs = (data.tMs as number) + track.clockOffsetMs;
    } else {
      sampleTimeMs = recvMs;
    }

    // Handle large jump (race reset / resume from online crash) immediately
    const last = track.snaps[track.snaps.length - 1];
    if (last && Math.abs(data.distanceM - last.distanceM) > TELEPORT_DIST_M) {
      track.snaps = [];
      track.outX = data.x;
      track.outDist = data.distanceM;
      track.outSpeedMps = speedMps;
      track.outYaw = 0;
      track.outRoll = 0;
    }

    // Guarantee strictly non-decreasing sample time for clean interpolation
    const prevTime = track.snaps.length > 0 ? track.snaps[track.snaps.length - 1].remoteMs : -Infinity;
    const clampedTime = sampleTimeMs < prevTime ? prevTime + 1 : sampleTimeMs;

    track.snaps.push({
      remoteMs: clampedTime,
      recvMs,
      seq,
      x: data.x,
      distanceM: data.distanceM,
      speedMps: data.crashed ? 0 : speedMps,
    });

    if (track.snaps.length > MAX_SNAPS) {
      track.snaps.splice(0, track.snaps.length - MAX_SNAPS);
    }
  }

  public sample(
    id: string,
    rawDt: number,
    fallback: { x: number; distanceM: number; speedKmh: number; crashed: boolean },
    playing: boolean,
    nowMs = performance.now()
  ): SmoothedRivalPose {
    let track = this.tracks.get(id);
    if (!track) {
      this.reset(id, fallback.x, fallback.distanceM, fallback.speedKmh / 3.6);
      track = this.tracks.get(id)!;
    }

    const dt = Math.min(0.05, Math.max(0.001, rawDt));
    const prevOutX = track.outX;
    let targetX = fallback.x;
    let targetDist = fallback.distanceM;
    let targetSpeedMps = fallback.crashed ? 0 : Math.max(0, fallback.speedKmh / 3.6);

    const snaps = track.snaps;
    if (snaps.length === 1) {
      const s = snaps[0];
      targetX = s.x;
      targetSpeedMps = playing && !fallback.crashed ? s.speedMps : 0;
      const extraSec = playing && !fallback.crashed ? Math.min(MAX_EXTRAP_SEC, Math.max(0, (nowMs - s.recvMs) / 1000)) : 0;
      targetDist = s.distanceM + targetSpeedMps * extraSec;
    } else if (snaps.length >= 2) {
      // Adaptive render delay: ~1.8x packet interval (clamped 95ms..210ms)
      const interpDelayMs = Math.min(210, Math.max(95, track.intervalEmaMs * 1.85 + 18));
      const renderTime = nowMs - interpDelayMs;

      const oldest = snaps[0];
      const newest = snaps[snaps.length - 1];

      if (renderTime <= oldest.remoteMs) {
        targetX = oldest.x;
        targetDist = oldest.distanceM;
        targetSpeedMps = oldest.speedMps;
      } else if (renderTime >= newest.remoteMs) {
        // Temporary lag spike — extrapolate smoothly forward without yanking backward
        const extraSec = playing && !fallback.crashed
          ? Math.min(MAX_EXTRAP_SEC, (renderTime - newest.remoteMs) / 1000)
          : 0;
        targetX = newest.x;
        targetSpeedMps = playing && !fallback.crashed ? newest.speedMps : 0;
        targetDist = newest.distanceM + targetSpeedMps * extraSec;
      } else {
        // Find bracketing snapshots (s0.remoteMs <= renderTime <= s1.remoteMs)
        let i = snaps.length - 2;
        while (i > 0 && snaps[i].remoteMs > renderTime) {
          i--;
        }
        const s0 = snaps[i];
        const s1 = snaps[i + 1];
        const span = Math.max(1, s1.remoteMs - s0.remoteMs);
        const t = Math.min(1, Math.max(0, (renderTime - s0.remoteMs) / span));

        // Smooth cubic ease for lateral steering (zero sharp corner kinks)
        const tSmooth = t * t * (3 - 2 * t);
        targetX = s0.x + (s1.x - s0.x) * tSmooth;

        // Cubic Hermite interpolation for longitudinal distance using exact speeds at both endpoints
        const spanSec = span / 1000;
        const t2 = t * t;
        const t3 = t2 * t;
        const h00 = 2 * t3 - 3 * t2 + 1;
        const h10 = t3 - 2 * t2 + t;
        const h01 = -2 * t3 + 3 * t2;
        const h11 = t3 - t2;
        const hermiteDist =
          h00 * s0.distanceM +
          h10 * spanSec * s0.speedMps +
          h01 * s1.distanceM +
          h11 * spanSec * s1.speedMps;

        // Guard against overshooting on harsh braking / weird spikes
        const minD = Math.min(s0.distanceM, s1.distanceM);
        const maxD = Math.max(s0.distanceM, s1.distanceM);
        targetDist = Math.min(maxD, Math.max(minD, hermiteDist));
        targetSpeedMps = s0.speedMps + (s1.speedMps - s0.speedMps) * t;
      }
    }

    // Snap if massive jump (reset/respawn); otherwise apply silky frame-rate-independent smoothing
    if (!track.initialized || Math.abs(targetDist - track.outDist) > TELEPORT_DIST_M) {
      track.outX = targetX;
      track.outDist = targetDist;
      track.outSpeedMps = targetSpeedMps;
      track.initialized = true;
    } else {
      const kX = 1 - Math.exp(-16 * dt);
      const kSpeed = 1 - Math.exp(-12 * dt);

      // Advance output distance continuously by smoothed speed, then gently absorb any drift
      if (playing && !fallback.crashed) {
        track.outDist += track.outSpeedMps * dt;
      }
      const distErr = targetDist - track.outDist;
      const kDist = Math.abs(distErr) > 6 ? 1 - Math.exp(-18 * dt) : 1 - Math.exp(-12 * dt);
      track.outDist += distErr * kDist;

      track.outX += (targetX - track.outX) * kX;
      track.outSpeedMps += (targetSpeedMps - track.outSpeedMps) * kSpeed;
    }

    // Subtle visual yaw & roll so rival lane changes look realistic instead of sliding sideways rigidly
    const vx = (track.outX - prevOutX) / dt;
    const clampedVx = Math.max(-14, Math.min(14, vx));
    const targetYaw = -clampedVx * 0.011;
    const targetRoll = -clampedVx * 0.004;
    const kRot = 1 - Math.exp(-10 * dt);
    track.outYaw += (targetYaw - track.outYaw) * kRot;
    track.outRoll += (targetRoll - track.outRoll) * kRot;

    return {
      x: track.outX,
      distanceM: track.outDist,
      speedMps: track.outSpeedMps,
      vx: clampedVx,
      yaw: track.outYaw,
      roll: track.outRoll,
    };
  }
}
