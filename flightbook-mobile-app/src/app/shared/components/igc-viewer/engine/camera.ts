/**
 * Camera modes:
 *  - glider: chase camera orbiting the glider; mouse orbit/zoom is kept by
 *    tracking the user's delta between ticks instead of resetting it.
 *  - pilot: first person from the harness, looking along the smoothed track;
 *    mouse drag looks around and eases back on release.
 */
import {
  BoundingSphere,
  Cartesian3,
  HeadingPitchRange,
  JulianDate,
  Math as CesiumMath,
  Matrix4,
  type Viewer,
} from 'cesium';
import type { GliderLayer } from './glider';

export type CameraMode = 'glider' | 'pilot';

const HEADING_TAU_S = 1.2; // smoothing time constant (wall clock)
/** Look-around offset decays with this wall-clock time constant (≈98 % back after 1 s). */
const LOOK_RETURN_TAU_S = 0.25;
const PILOT_EYE_ABOVE_FIX_M = 1.2;
const PILOT_PITCH = CesiumMath.toRadians(-10);
const MIN_CHASE_RANGE_M = 15;
const MAX_CHASE_RANGE_M = 5000;
const MIN_CHASE_CLEARANCE_M = 25;
const MIN_PILOT_CLEARANCE_M = 2;
const CHASE_PITCH_LIMITS = [CesiumMath.toRadians(-89), CesiumMath.toRadians(20)] as const;
const defaultChase = () => ({
  headingOffset: CesiumMath.toRadians(-25),
  pitch: CesiumMath.toRadians(-18),
  range: 75,
});

export class CameraController {
  mode: CameraMode = 'glider';
  /** When false the controller leaves the camera alone (e.g. during a fly-to). */
  enabled = false;

  private glider: GliderLayer | null = null;
  /** The user's chase preferences (heading offset, pitch, range); reset per flight. */
  private chase = defaultChase();
  private readBack: { heading: number; pitch: number; range: number } | null = null;
  private smoothedHeading: number | null = null; // compass degrees
  private lastWallMs = performance.now();
  private look = { heading: 0, pitch: 0, dragging: false, x: 0, y: 0 };
  private readonly scratch = new Cartesian3();

  constructor(
    private readonly viewer: Viewer,
    private readonly onModeChange: (mode: CameraMode) => void = () => {},
  ) {
    viewer.clock.onTick.addEventListener((clock) => this.update(clock.currentTime));
    this.installPilotLook(viewer.canvas);
  }

  /** Follow a new flight's glider, starting from the default chase view. */
  attach(glider: GliderLayer): void {
    this.glider = glider;
    this.chase = defaultChase();
    this.snap();
  }

  /**
   * Forget the current glider (e.g. while another file loads): stop any fly-to
   * and hand the camera back to normal map navigation in glider mode.
   */
  detach(): void {
    this.enabled = false;
    this.glider = null;
    const camera = this.viewer.camera;
    camera.cancelFlight();
    camera.lookAtTransform(Matrix4.IDENTITY);
    this.viewer.scene.screenSpaceCameraController.enableInputs = true;
    this.look = { heading: 0, pitch: 0, dragging: false, x: 0, y: 0 };
    if (this.mode !== 'glider') {
      this.mode = 'glider';
      this.onModeChange('glider');
    }
  }

  /** Snap the smoothed heading on the next update (after a seek/scrub). */
  snap(): void {
    this.smoothedHeading = null;
    this.readBack = null;
  }

  setMode(mode: CameraMode): void {
    if (mode === this.mode) return;
    this.mode = mode;
    this.readBack = null;
    this.look.heading = 0;
    this.look.pitch = 0;
    const ctrl = this.viewer.scene.screenSpaceCameraController;
    ctrl.enableInputs = mode === 'glider';
    this.glider?.setVisible(mode === 'glider');
    if (mode === 'pilot') this.viewer.camera.lookAtTransform(Matrix4.IDENTITY);
    this.update(this.viewer.clock.currentTime);
    this.viewer.scene.requestRender();
    this.onModeChange(mode);
  }

  toggle(): void {
    this.setMode(this.mode === 'glider' ? 'pilot' : 'glider');
  }

  /** Animated flight to the chase position at `time`; enables the controller afterwards. */
  flyToStart(time: JulianDate, durationS = 2.5): Promise<void> {
    this.enabled = false;
    const glider = this.glider;
    const target = glider?.position.getValue(time, new Cartesian3());
    if (!glider || !target) return Promise.resolve();
    const heading = CesiumMath.toRadians(glider.headingAt(time)) + this.chase.headingOffset;
    return new Promise((resolve) => {
      const done = () => {
        // a newer file may have been loaded while flying: leave its state alone
        if (this.glider !== glider) return resolve();
        this.enabled = true;
        this.snap();
        this.update(time);
        this.viewer.scene.requestRender();
        resolve();
      };
      this.viewer.camera.flyToBoundingSphere(new BoundingSphere(target, 1), {
        offset: new HeadingPitchRange(heading, this.chase.pitch, this.chase.range),
        duration: durationS,
        complete: done,
        cancel: done,
      });
    });
  }

  update(time: JulianDate): void {
    // true elapsed wall-clock time, so easing is frame-rate independent even at a few fps
    const now = performance.now();
    const dt = Math.max(0, (now - this.lastWallMs) / 1000);
    this.lastWallMs = now;
    if (!this.enabled || !this.glider) return;

    const target = this.glider.position.getValue(time, this.scratch);
    if (!target) return;
    const heading = this.glider.headingAt(time);
    if (this.smoothedHeading === null) this.smoothedHeading = heading;
    else {
      const delta = ((heading - this.smoothedHeading + 540) % 360) - 180;
      this.smoothedHeading += delta * (1 - Math.exp(-dt / HEADING_TAU_S));
    }
    const headingRad = CesiumMath.toRadians(this.smoothedHeading);

    if (this.mode === 'glider') this.updateChase(target, headingRad);
    else this.updatePilot(target, headingRad, dt);
  }

  private updateChase(target: Cartesian3, headingRad: number): void {
    const camera = this.viewer.camera;
    // Pick up whatever the user did with the mouse since the last tick. Deltas
    // (not absolute values) are applied, so a terrain-forced pitch/range below
    // never becomes the user's stored preference.
    if (this.readBack) {
      const range = Cartesian3.magnitude(camera.position);
      const dh = CesiumMath.negativePiToPi(camera.heading - this.readBack.heading);
      if (Math.abs(dh) > 1e-4) this.chase.headingOffset += dh;
      const dp = camera.pitch - this.readBack.pitch;
      if (Math.abs(dp) > 1e-4) {
        this.chase.pitch = CesiumMath.clamp(this.chase.pitch + dp, ...CHASE_PITCH_LIMITS);
      }
      if (Math.abs(range - this.readBack.range) > 1e-2 && this.readBack.range > 0) {
        const scaled = this.chase.range * (range / this.readBack.range);
        this.chase.range = CesiumMath.clamp(scaled, MIN_CHASE_RANGE_M, MAX_CHASE_RANGE_M);
      }
    }
    // Keep the camera itself above the terrain, even if the glider is below it
    // (e.g. datum clamp): first tilt down, then back off.
    let pitch = this.chase.pitch;
    let range = this.chase.range;
    for (let i = 0; i < 30; i++) {
      camera.lookAt(target, new HeadingPitchRange(headingRad + this.chase.headingOffset, pitch, range));
      const ground = this.viewer.scene.globe.getHeight(camera.positionCartographic);
      if (ground === undefined || camera.positionCartographic.height - ground >= MIN_CHASE_CLEARANCE_M) break;
      if (pitch > CesiumMath.toRadians(-85)) pitch = Math.max(CesiumMath.toRadians(-85), pitch - CesiumMath.toRadians(6));
      else if (range < MAX_CHASE_RANGE_M) range = Math.min(MAX_CHASE_RANGE_M, range * 1.4);
      else break;
    }
    this.readBack = {
      heading: camera.heading,
      pitch: camera.pitch,
      range: Cartesian3.magnitude(camera.position),
    };
  }

  private updatePilot(target: Cartesian3, headingRad: number, dt: number): void {
    if (!this.look.dragging) {
      const k = Math.exp(-dt / LOOK_RETURN_TAU_S);
      this.look.heading *= k;
      this.look.pitch *= k;
      if (Math.abs(this.look.heading) < 1e-3) this.look.heading = 0;
      if (Math.abs(this.look.pitch) < 1e-3) this.look.pitch = 0;
    }
    const globe = this.viewer.scene.globe;
    const carto = globe.ellipsoid.cartesianToCartographic(target);
    const ground = carto ? globe.getHeight(carto) : undefined;
    let eyeHeight = PILOT_EYE_ABOVE_FIX_M;
    // never put the eye below the terrain (e.g. track sunk by a clamped datum)
    if (carto && ground !== undefined && carto.height + eyeHeight < ground + MIN_PILOT_CLEARANCE_M) {
      eyeHeight = ground + MIN_PILOT_CLEARANCE_M - carto.height;
    }
    const up = globe.ellipsoid.geodeticSurfaceNormal(target, new Cartesian3());
    const eye = Cartesian3.add(target, Cartesian3.multiplyByScalar(up, eyeHeight, up), up);
    this.viewer.camera.setView({
      destination: eye,
      orientation: {
        heading: headingRad + this.look.heading,
        pitch: CesiumMath.clamp(PILOT_PITCH + this.look.pitch, -1.4, 1.2),
        roll: 0,
      },
    });
  }

  private installPilotLook(canvas: HTMLCanvasElement): void {
    canvas.addEventListener('pointerdown', (e) => {
      if (this.mode !== 'pilot') return;
      this.look.dragging = true;
      this.look.x = e.clientX;
      this.look.y = e.clientY;
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!this.look.dragging) return;
      this.look.heading += (e.clientX - this.look.x) * 0.005;
      this.look.pitch -= (e.clientY - this.look.y) * 0.005;
      this.look.heading = CesiumMath.clamp(this.look.heading, -Math.PI, Math.PI);
      this.look.pitch = CesiumMath.clamp(this.look.pitch, -1.2, 1.2);
      this.look.x = e.clientX;
      this.look.y = e.clientY;
      this.viewer.scene.requestRender();
    });
    const end = () => (this.look.dragging = false);
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
  }
}
