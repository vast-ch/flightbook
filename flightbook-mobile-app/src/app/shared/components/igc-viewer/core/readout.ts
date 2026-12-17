/** Live readout values for the 3D viewer: pure, the component renders them. */
import { varioToCss } from './colors';
import { sampleFlight, type Flight } from './flight';

export interface ReadoutValues {
  time: string;
  gps: string;
  baro: string;
  ground: string;
  agl: string;
  /** The rendered height is below the terrain. */
  aglBelow: boolean;
  vario: string;
  /** Climb-rate colour, matching the track. */
  varioColor: string;
  speed: string;
}

/** Height above ground as shown: the real value, negative if the track is below the terrain. */
export function aglText(alt: number, ground: number): { text: string; below: boolean } {
  if (!Number.isFinite(ground)) return { text: '–', below: false };
  const v = Math.round(alt - ground);
  return v < 0 ? { text: `−${-v} m`, below: true } : { text: `${v} m`, below: false };
}

const TIME_FORMAT = new Intl.DateTimeFormat(undefined, {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});

export function formatReadout(
  flight: Flight,
  ground: number[],
  /** Altitude series `ground` is referenced to (AGL = that altitude − ground). */
  series: 'gps' | 'baro',
  timeMs: number,
): ReadoutValues {
  const s = sampleFlight(flight, timeMs);
  const i = s.index;
  const j = Math.min(i + 1, ground.length - 1);
  const span = flight.fixes[j]!.time - flight.fixes[i]!.time;
  const f = span > 0 ? (s.time - flight.fixes[i]!.time) / span : 0;
  const g = ground[i]! + (ground[j]! - ground[i]!) * f;
  const agl = aglText(series === 'baro' ? s.pressureAlt : s.gpsAlt, g);
  return {
    time: TIME_FORMAT.format(new Date(s.time)),
    gps: `${Math.round(s.gpsAlt)} m`,
    baro: `${Math.round(s.pressureAlt)} m`,
    ground: Number.isFinite(g) ? `${Math.round(g)} m` : '–',
    agl: agl.text,
    aglBelow: agl.below,
    vario: `${s.vario >= 0 ? '+' : ''}${s.vario.toFixed(1)} m/s`,
    varioColor: varioToCss(s.vario),
    speed: `${Math.round(s.speed * 3.6)} km/h`,
  };
}
