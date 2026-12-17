/**
 * The flight track as a single polyline primitive with per-vertex climb-rate
 * colors, plus a faint ground-clamped shadow for depth perception.
 *
 * Pipeline: fixes → light smoothing (GPS jitter) → Douglas-Peucker (drop
 * nearly collinear points, cheap straight glides) → centripetal Catmull-Rom
 * spline through the kept points, subdivided by turn angle (round thermal
 * circles). The glider is sampled on the same spline.
 *
 * The primitive is made of short time chunks (geometry instances with a show
 * attribute) so the part right around the eye can be hidden in pilot view.
 */
import {
  ArcType,
  Cartesian3,
  Color,
  ColorGeometryInstanceAttribute,
  GeometryInstance,
  GroundPolylineGeometry,
  GroundPolylinePrimitive,
  PolylineColorAppearance,
  PolylineGeometry,
  Primitive,
  ShowGeometryInstanceAttribute,
  type Scene,
} from 'cesium';
import { downsampleIndices } from '../core/altitude';
import { varioToRgba } from '../core/colors';
import type { Flight } from '../core/flight';
import { chunkRanges, chunksInWindow } from '../core/track-chunks';
import { simplifyIndices, smoothPoints } from '../core/track-geometry';
import { splineTrack, type CurveSample } from '../core/track-spline';

const SHADOW_MAX_POINTS = 2000;
const CHUNK_MS = 4000;
/** ±1 fix at 1 Hz logging: removes GPS jitter, shrinks a 55 m thermal circle by < 1 %. */
const SMOOTH_HALF_WINDOW_MS = 1500;
/** Douglas-Peucker tolerance (m) for the drawn track. */
const SIMPLIFY_TOLERANCE_M = 0.8;
/** Spline subdivision: at most this turn (°) per drawn piece… */
const SPLINE_MAX_TURN_DEG = 10;
/** …and about this distance (m) between a drawn piece and the curve. */
const SPLINE_MAX_SAGITTA_M = 0.5;
/** 1 m/s of vario difference counts like this many metres, so colour changes are kept. */
const VARIO_WEIGHT_M = 1.5;

/** Fixes up to this long after launch are drawn raw (unsmoothed), on the ground run. */
const RAW_AFTER_LAUNCH_MS = 5000;

/**
 * Rendered position of every fix: lightly smoothed, at `renderHeight`. Input
 * for `trackCurve`.
 * Fixes up to shortly after launch stay raw so the takeoff keeps its height.
 */
export function trackPositions(
  flight: Flight,
  renderHeight: number[],
  launchIndex: number | null,
): Cartesian3[] {
  const raw = flight.fixes.map((f, i) => {
    const c = Cartesian3.fromDegrees(f.lon, f.lat, renderHeight[i]!);
    return [c.x, c.y, c.z];
  });
  const times = flight.fixes.map((f) => f.time);
  const rawUntil = (launchIndex === null ? times[0]! : times[launchIndex]!) + RAW_AFTER_LAUNCH_MS;
  return smoothPoints(raw, times, SMOOTH_HALF_WINDOW_MS, (i) => times[i]! <= rawUntil).map(
    ([x, y, z]) => new Cartesian3(x, y, z),
  );
}

/** Smooth curve of the flight: `line` is drawn, `glider` drives the glider (same spline). */
export interface TrackCurve {
  line: CurveSample[];
  glider: CurveSample[];
}

export function trackCurve(flight: Flight, positions: Cartesian3[], launchIndex: number | null): TrackCurve {
  const points = positions.map((p) => [p.x, p.y, p.z]);
  // drop nearly collinear vertices (also in colour); never simplify the takeoff away
  const kept = simplifyIndices(
    points.map((p, i) => [...p, flight.fixes[i]!.vario * VARIO_WEIGHT_M]),
    SIMPLIFY_TOLERANCE_M,
    launchIndex === null ? [] : [launchIndex],
  );
  return splineTrack(
    points,
    flight.fixes.map((f) => f.time),
    kept,
    { maxTurnDeg: SPLINE_MAX_TURN_DEG, maxSagittaM: SPLINE_MAX_SAGITTA_M },
  );
}

/** Climb rate at a fractional fix index. */
function varioAt(flight: Flight, fix: number): number {
  const i = Math.floor(fix);
  const j = Math.min(i + 1, flight.fixes.length - 1);
  const a = flight.fixes[i]!.vario;
  return a + (flight.fixes[j]!.vario - a) * (fix - i);
}

export interface TrackLayer {
  vertexCount: number;
  /** True once the polyline primitive is in the scene and ready to render. */
  readonly ready: boolean;
  /** Hide the track within [fromMs, toMs]; `null` shows everything again. */
  setHiddenWindow(window: { fromMs: number; toMs: number } | null): void;
  destroy(): void;
}

/** Track primitives currently created by this module (for tests/diagnostics). */
const trackPrimitives = new WeakSet<object>();

/** Number of flight-track primitives present in the scene. */
export function countTrackPrimitives(scene: Scene): number {
  let count = 0;
  for (let i = 0; i < scene.primitives.length; i++) {
    if (trackPrimitives.has(scene.primitives.get(i) as object)) count++;
  }
  return count;
}

export function addTrack(scene: Scene, flight: Flight, curve: TrackCurve): TrackLayer {
  const positions = curve.line.map((v) => new Cartesian3(v.p[0], v.p[1], v.p[2]));
  const colors = curve.line.map((v) => {
    const [r, g, b, a] = varioToRgba(varioAt(flight, v.fix));
    return new Color(r, g, b, a);
  });

  const times = curve.line.map((v) => v.time);
  const chunks = chunkRanges(times, CHUNK_MS, (a, b) =>
    Cartesian3.equalsEpsilon(positions[a]!, positions[b]!, 0, 0.01),
  );
  const track = scene.primitives.add(
    new Primitive({
      geometryInstances: chunks.map(
        (c, k) =>
          new GeometryInstance({
            id: k,
            geometry: new PolylineGeometry({
              positions: positions.slice(c.start, c.end + 1),
              colors: colors.slice(c.start, c.end + 1),
              colorsPerVertex: true,
              width: 3,
              arcType: ArcType.NONE,
            }),
            attributes: { show: new ShowGeometryInstanceAttribute(true) },
          }),
      ),
      appearance: new PolylineColorAppearance({ translucent: false }),
      asynchronous: false,
    }),
  ) as Primitive;
  trackPrimitives.add(track);

  const shadowIdx = downsampleIndices(positions.length, SHADOW_MAX_POINTS);
  const shadow = scene.groundPrimitives.add(
    new GroundPolylinePrimitive({
      geometryInstances: new GeometryInstance({
        geometry: new GroundPolylineGeometry({
          positions: shadowIdx.map((i) => positions[i]!),
          width: 2,
        }),
        attributes: {
          color: ColorGeometryInstanceAttribute.fromColor(new Color(0, 0, 0, 0.35)),
        },
      }),
      appearance: new PolylineColorAppearance(),
    }),
  ) as GroundPolylinePrimitive;

  scene.requestRender();
  let hidden = new Set<number>();

  return {
    vertexCount: positions.length,
    get ready() {
      return scene.primitives.contains(track) && track.ready;
    },
    setHiddenWindow(window) {
      const next = new Set(window ? chunksInWindow(times, chunks, window.fromMs, window.toMs) : []);
      if (!track.ready || sameSet(next, hidden)) return;
      for (const k of new Set([...hidden, ...next])) {
        const attrs = track.getGeometryInstanceAttributes(k);
        if (attrs) attrs.show = ShowGeometryInstanceAttribute.toValue(!next.has(k), attrs.show);
      }
      hidden = next;
      scene.requestRender();
    },
    destroy() {
      scene.primitives.remove(track);
      scene.groundPrimitives.remove(shadow);
    },
  };
}

function sameSet(a: Set<number>, b: Set<number>): boolean {
  if (a.size !== b.size) return false;
  for (const v of a) if (!b.has(v)) return false;
  return true;
}
