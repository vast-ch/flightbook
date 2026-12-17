/**
 * Entry point of the Cesium side of the 3D viewer. This module (and the files
 * it imports from `engine/`) are the only ones that import `cesium`; the
 * component reaches it through a dynamic `import()` only, so Cesium lands in
 * its own lazy chunk and is downloaded when the viewer opens, never before.
 *
 * `CESIUM_BASE_URL` must be set before this module loads - see
 * `loadIgcEngine()` in the component.
 */
import { JulianDate } from 'cesium';
import { computeAltitudeProfile, type AltitudeSeries } from '../core/altitude';
import { altitudeNotices, type AltitudeNotice } from '../core/altitude-notice';
import type { Flight } from '../core/flight';
import { CameraController, type CameraMode } from './camera';
import { addGlider, type GliderLayer } from './glider';
import { Playback } from './playback';
import { addTrack, trackCurve, trackPositions, type TrackLayer } from './track';
import { createViewer, type FirstViewResult } from './viewer';

export type { CameraMode, FirstViewResult };

/** In pilot view hide the track this close (in flight time) to the eye. */
const PILOT_TRACK_GAP_MS = 4000;

export interface IgcEngineEvents {
  /** While playing (every frame) and after every seek: keep the handler cheap. */
  onTime(timeMs: number): void;
  onState(playing: boolean, multiplier: number): void;
  onMode(mode: CameraMode): void;
}

export interface LoadedFlight {
  /** Ground under every fix, in the reference of `series` (for the barogram and AGL). */
  ground: number[];
  series: AltitudeSeries;
  notices: AltitudeNotice[];
}

export interface IgcEngine {
  /** Resolves once the overview's terrain and imagery are in (or on timeout/failure). */
  readonly firstView: Promise<FirstViewResult>;
  /** Altitude correction against the terrain, then track, glider and the fly-in. */
  load(flight: Flight): Promise<LoadedFlight | null>;
  /** Resolves after the camera fly-in to the takeoff. */
  flyToStart(): Promise<void>;
  togglePlay(): void;
  pause(): void;
  seek(timeMs: number): void;
  setSpeed(multiplier: number): void;
  toggleMode(): void;
  setBuildings(visible: boolean): void;
  /** Stop the render loop entirely (app in background, page left). */
  suspend(): void;
  resume(): void;
  /** Frees the WebGL context. The engine is unusable afterwards. */
  destroy(): void;
}

/** Throws when the 3D map cannot start (typically: no WebGL). */
export function createIgcEngine(container: HTMLElement, events: IgcEngineEvents): IgcEngine {
  const swiss = createViewer(container);
  const { viewer, terrainSamplers } = swiss;
  let destroyed = false;
  let flight: Flight | null = null;
  let track: TrackLayer | null = null;
  let glider: GliderLayer | null = null;

  const camera = new CameraController(viewer, (mode) => events.onMode(mode));
  const playback = new Playback(viewer, {
    onTime: (ms) => events.onTime(ms),
    onSeek: () => camera.snap(),
    onState: (playing, multiplier) => events.onState(playing, multiplier),
  });

  viewer.clock.onTick.addEventListener((clock) => {
    if (!track) return;
    if (camera.mode !== 'pilot') return track.setHiddenWindow(null);
    const t = JulianDate.toDate(clock.currentTime).getTime();
    track.setHiddenWindow({ fromMs: t - PILOT_TRACK_GAP_MS, toMs: t + PILOT_TRACK_GAP_MS });
  });

  return {
    firstView: swiss.firstView,

    async load(next: Flight): Promise<LoadedFlight | null> {
      const profile = await computeAltitudeProfile(
        {
          times: next.fixes.map((f) => f.time),
          positions: next.fixes.map((f) => ({ lat: f.lat, lon: f.lon })),
          gpsAlt: next.fixes.map((f) => f.gpsAlt),
          baroAlt: next.fixes.map((f) => f.pressureAlt),
          valid: next.fixes.map((f) => f.valid),
          speed: next.fixes.map((f) => f.speed),
        },
        terrainSamplers,
      );
      if (destroyed) return null; // closed while the terrain was sampled

      flight = next;
      const positions = trackPositions(next, profile.renderHeight, profile.launchIndex);
      const curve = trackCurve(next, positions, profile.launchIndex);
      track = addTrack(viewer.scene, next, curve);
      glider = addGlider(viewer, next, curve.glider);
      camera.attach(glider);
      camera.setMode('glider');
      glider.setVisible(true);
      playback.load(next);
      return { ground: profile.ground, series: profile.series, notices: altitudeNotices(profile) };
    },

    flyToStart() {
      if (!flight || destroyed) return Promise.resolve();
      return camera.flyToStart(JulianDate.fromDate(new Date(flight.startTime)));
    },

    togglePlay: () => playback.toggle(),
    pause: () => playback.pause(),
    seek: (ms) => playback.seek(ms),
    setSpeed: (multiplier) => playback.setMultiplier(multiplier),
    toggleMode: () => camera.toggle(),
    setBuildings: (visible) => swiss.setBuildings(visible),

    suspend() {
      if (destroyed) return;
      playback.pause();
      viewer.useDefaultRenderLoop = false;
    },

    resume() {
      if (destroyed) return;
      viewer.useDefaultRenderLoop = true;
      viewer.scene.requestRender();
    },

    destroy() {
      if (destroyed) return;
      destroyed = true;
      playback.pause();
      camera.detach();
      track?.destroy();
      glider?.destroy();
      track = glider = null;
      flight = null;
      viewer.destroy();
    },
  };
}
