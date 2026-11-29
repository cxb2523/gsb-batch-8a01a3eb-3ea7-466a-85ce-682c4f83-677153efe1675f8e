// One cancellable chain for every camera move.
//
// The scene used to keep independent ideas of "where the camera should be": the
// OrbitControls pivot, a flight tween, and a separate home tween. Starting a
// second flight halfway through the first overwrote the tween in place, and
// nothing tied a selection to the flight it had started. This module is the one
// place that owns an in-flight move:
//
//   * every move carries a monotonic token; a token that is not newer than the
//     current one is rejected, so a stale flight can never advance again;
//   * a new move samples its start pose from the live camera, so replacing a
//     flight never makes the camera snap back to the old flight's origin;
//   * cancel() freezes the chain on the current frame — the caller leaves the
//     camera exactly where it was grabbed;
//   * `immediate` (prefers-reduced-motion) jumps straight to the destination
//     while keeping the same token bookkeeping.
//
// It is deliberately free of three.js and React so the cancellation paths can
// be tested in node (see scripts/interaction.test.mjs).

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface CameraPose {
  pos: Vec3;
  look: Vec3;
}

export interface CameraShot {
  /** where the camera should end up */
  pos: Vec3;
  /** where it should be looking (the orbit pivot) */
  look: Vec3;
}

export const vec3 = (x = 0, y = 0, z = 0): Vec3 => ({ x, y, z });

export const copyVec3 = (v: Vec3): Vec3 => ({ x: v.x, y: v.y, z: v.z });

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

const lerpPose = (a: CameraPose, b: CameraPose, t: number): CameraPose => ({
  pos: vec3(lerp(a.pos.x, b.pos.x, t), lerp(a.pos.y, b.pos.y, t), lerp(a.pos.z, b.pos.z, t)),
  look: vec3(lerp(a.look.x, b.look.x, t), lerp(a.look.y, b.look.y, t), lerp(a.look.z, b.look.z, t)),
});

export class CameraChain {
  readonly rate: number;
  private token = 0;
  private flying = false;
  private t = 1;
  private from: CameraPose = { pos: vec3(), look: vec3() };
  private to: CameraPose = { pos: vec3(), look: vec3() };
  private current: CameraPose = { pos: vec3(), look: vec3() };

  /** `rate` is linear progress per second; 0.7 gives the 1.4s flight. */
  constructor(rate = 0.7) {
    this.rate = rate;
  }

  get currentToken(): number {
    return this.token;
  }

  get isFlying(): boolean {
    return this.flying;
  }

  /** 0..1 progress of the current (or last) move. */
  get progress(): number {
    return this.t;
  }

  /** A copy of the pose the camera should currently be at. */
  pose(): CameraPose {
    return { pos: copyVec3(this.current.pos), look: copyVec3(this.current.look) };
  }

  /**
   * Begin a move. Returns false when the token is not newer than the current
   * one — either a repeated command or a late arrival from a flight that has
   * already been replaced.
   */
  start(token: number, shot: CameraShot, at: CameraPose, immediate = false): boolean {
    if (!Number.isFinite(token) || token <= this.token) return false;

    this.token = token;
    this.from = { pos: copyVec3(at.pos), look: copyVec3(at.look) };
    this.to = { pos: copyVec3(shot.pos), look: copyVec3(shot.look) };
    this.current = { pos: copyVec3(at.pos), look: copyVec3(at.look) };

    if (immediate) {
      this.current = { pos: copyVec3(this.to.pos), look: copyVec3(this.to.look) };
      this.t = 1;
      this.flying = false;
    } else {
      this.t = 0;
      this.flying = true;
    }
    return true;
  }

  /** Stop the tween on the current frame; the camera must not jump. */
  cancel(): CameraPose {
    this.flying = false;
    return this.pose();
  }

  /**
   * Stop the current move on behalf of a command token. A stale token is
   * refused, so a late cancel cannot freeze a newer flight.
   */
  cancelWith(token: number): boolean {
    if (!Number.isFinite(token) || token <= this.token) return false;
    this.token = token;
    this.flying = false;
    return true;
  }

  /** Advance the flight. A no-op (returns the frozen pose) when not flying. */
  step(delta: number): CameraPose {
    if (!this.flying) return this.pose();

    const d = Number.isFinite(delta) && delta > 0 ? delta : 0;
    this.t = Math.min(1, this.t + d * this.rate);
    // ease-out cubic, the reference curve
    const e = 1 - Math.pow(1 - this.t, 3);
    this.current = lerpPose(this.from, this.to, e);
    if (this.t >= 1) this.flying = false;
    return this.pose();
  }
}

export interface FocusTargetLike {
  x: number;
  z: number;
  h: number;
}

/**
 * Where the camera should stand to look at a tower: outside it, on the side
 * facing away from downtown, at a distance/height that follows the tower.
 */
export function focusShot(target: FocusTargetLike, opts: { mobile?: boolean } = {}): CameraShot {
  const mobile = opts.mobile ?? false;
  const k = Math.min(1.9, Math.max(0.62, target.h / 110));
  const dist = (mobile ? 300 : 180) * k;
  const camH = (mobile ? 200 : 120) * k;

  // point away from the city centre, so the shot looks back across the tower
  const len = Math.hypot(target.x, target.z);
  const nx = len > 1 ? target.x / len : 0.707;
  const nz = len > 1 ? target.z / len : 0.707;

  return {
    pos: vec3(target.x + nx * dist, target.h + camH, target.z + nz * dist),
    look: vec3(target.x, Math.max(0, target.h + 15), target.z),
  };
}
