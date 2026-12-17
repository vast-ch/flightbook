/**
 * The glider entity: time-dynamic position (SampledPositionProperty over all
 * fixes) with an orientation that follows the track heading and banks in turns.
 */
import {
  Cartesian3,
  CallbackProperty,
  Entity,
  HeadingPitchRoll,
  JulianDate,
  Math as CesiumMath,
  SampledPositionProperty,
  Transforms,
  type Viewer,
} from 'cesium';
import { sampleFlight, type Flight } from '../core/flight';
import { buildGliderGltfDataUri } from '../core/glider-model';
import type { CurveSample } from '../core/track-spline';

const GRAVITY = 9.81;
const MAX_BANK_RAD = CesiumMath.toRadians(55);

export interface GliderLayer {
  entity: Entity;
  position: SampledPositionProperty;
  /** Compass heading of the track (degrees) at a time. */
  headingAt(time: JulianDate): number;
  setVisible(visible: boolean): void;
  destroy(): void;
}

/**
 * `samples`: the glider path on the track spline (every fix plus the spline
 * subdivisions, see `trackCurve`), so linear interpolation stays on the curve.
 */
export function addGlider(viewer: Viewer, flight: Flight, samples: CurveSample[]): GliderLayer {
  const position = new SampledPositionProperty();
  position.addSamples(
    samples.map((s) => JulianDate.fromDate(new Date(s.time))),
    samples.map((s) => new Cartesian3(s.p[0], s.p[1], s.p[2])),
  );

  const headingAt = (time: JulianDate) =>
    sampleFlight(flight, JulianDate.toDate(time).getTime()).heading;

  const scratchPos = new Cartesian3();
  const hpr = new HeadingPitchRoll();
  const orientation = new CallbackProperty((time) => {
    if (!time) return undefined;
    const ms = JulianDate.toDate(time).getTime();
    const p = position.getValue(time, scratchPos);
    if (!p) return undefined;
    const now = sampleFlight(flight, ms);
    // bank angle from turn rate: tan(φ) = v·ω / g
    const before = sampleFlight(flight, ms - 1000).heading;
    const after = sampleFlight(flight, ms + 1000).heading;
    const turnRate = CesiumMath.toRadians((((after - before + 540) % 360) - 180) / 2);
    const bank = CesiumMath.clamp(Math.atan((now.speed * turnRate) / GRAVITY), -MAX_BANK_RAD, MAX_BANK_RAD);
    // Cesium HPR heading 0 = model +X points east; compass 0 = north.
    hpr.heading = CesiumMath.toRadians(now.heading - 90);
    hpr.pitch = 0;
    hpr.roll = bank;
    return Transforms.headingPitchRollQuaternion(p, hpr);
  }, false);

  const entity = viewer.entities.add({
    name: 'glider',
    position,
    orientation,
    model: {
      uri: buildGliderGltfDataUri(),
      minimumPixelSize: 56,
      maximumScale: 40,
      runAnimations: false,
    },
  });

  return {
    entity,
    position,
    headingAt,
    setVisible(visible: boolean) {
      entity.show = visible;
    },
    destroy() {
      viewer.entities.remove(entity);
    },
  };
}
