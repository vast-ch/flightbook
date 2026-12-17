/**
 * Flight model: parse an IGC file into fixes with derived climb rate,
 * ground speed and heading. Pure (no Cesium / DOM), unit tested.
 */
import IGCParser from 'igc-parser';
import { bearingDeg, distanceM, lerpAngleDeg } from './geo';

export interface RawFix {
  /** Unix time in ms (UTC). */
  time: number;
  lat: number;
  lon: number;
  gpsAlt: number | null;
  pressureAlt: number | null;
  valid: boolean;
}

export interface Fix {
  time: number;
  lat: number;
  lon: number;
  /** GPS altitude in m (falls back to pressure altitude when missing). */
  gpsAlt: number;
  /** Pressure altitude in m (falls back to GPS altitude when missing). */
  pressureAlt: number;
  valid: boolean;
  /** Smoothed climb rate in m/s. */
  vario: number;
  /** Ground speed in m/s. */
  speed: number;
  /** Smoothed track heading in degrees, 0 = north. */
  heading: number;
}

export interface Flight {
  fixes: Fix[];
  startTime: number;
  endTime: number;
  pilot: string | null;
  glider: string | null;
  date: string | null;
}

export interface FlightMeta {
  pilot?: string | null;
  glider?: string | null;
  date?: string | null;
}

/** Half width of the time window used to smooth vario, speed and heading. */
const SMOOTH_HALF_WINDOW_MS = 2500;
/** Below this displacement the heading is considered undefined (kept). */
const MIN_HEADING_DISTANCE_M = 2;

export function parseFlight(text: string): Flight {
  let igc: IGCParser.IGCFile;
  try {
    igc = parseLenient(text);
  } catch (err) {
    throw new Error(`Not a valid IGC file: ${(err as Error).message}`);
  }
  const raw: RawFix[] = igc.fixes.map((b) => ({
    time: b.timestamp,
    lat: b.latitude,
    lon: b.longitude,
    gpsAlt: b.gpsAltitude,
    pressureAlt: b.pressureAltitude,
    valid: b.valid,
  }));
  return buildFlight(raw, { pilot: igc.pilot, glider: igc.gliderType, date: igc.date });
}

function parseLenient(text: string): IGCParser.IGCFile {
  try {
    return IGCParser.parse(text, { lenient: true });
  } catch (err) {
    // Some loggers/apps omit the mandatory A record; the parser refuses those.
    if (/Missing A record/.test((err as Error).message)) {
      return IGCParser.parse(`AXXX\n${text}`, { lenient: true });
    }
    throw err;
  }
}

export function buildFlight(raw: RawFix[], meta: FlightMeta = {}): Flight {
  const clean = sanitize(raw);
  if (clean.length < 2) {
    throw new Error(`IGC file needs at least 2 usable position fixes (found ${clean.length})`);
  }
  const { gpsAlt, pressureAlt, hasBaro } = fillAltitudes(clean);
  const fixes: Fix[] = clean.map((f, i) => ({
    time: f.time,
    lat: f.lat,
    lon: f.lon,
    valid: f.valid,
    gpsAlt: gpsAlt[i]!,
    pressureAlt: pressureAlt[i]!,
    vario: 0,
    speed: 0,
    heading: 0,
  }));
  // pressure altitude is much smoother than GPS altitude: prefer it for the vario
  deriveKinematics(fixes, hasBaro ? pressureAlt : gpsAlt);

  return {
    fixes,
    startTime: fixes[0]!.time,
    endTime: fixes[fixes.length - 1]!.time,
    pilot: meta.pilot ?? null,
    glider: meta.glider ?? null,
    date: meta.date ?? null,
  };
}

/** Drop non-monotonic times and null-island fixes. */
function sanitize(raw: RawFix[]): RawFix[] {
  const out: RawFix[] = [];
  let lastTime = -Infinity;
  for (const r of raw) {
    if (!Number.isFinite(r.time) || r.time <= lastTime) continue;
    if (!Number.isFinite(r.lat) || !Number.isFinite(r.lon) || (r.lat === 0 && r.lon === 0)) continue;
    lastTime = r.time;
    out.push(r);
  }
  return out;
}

function usable(alt: number | null): number | null {
  return alt === null || !Number.isFinite(alt) || alt === 0 ? null : alt;
}

/**
 * Fill altitude gaps without mixing datums: isolated gaps are interpolated
 * within the same series; gaps at the edges use the other series shifted by the
 * median difference between the two. A series missing in the whole file is
 * replaced by the other one wholesale.
 */
function fillAltitudes(fixes: RawFix[]): { gpsAlt: number[]; pressureAlt: number[]; hasBaro: boolean } {
  const times = fixes.map((f) => f.time);
  const gps = fixes.map((f) => usable(f.gpsAlt));
  const baro = fixes.map((f) => usable(f.pressureAlt));
  const hasGps = gps.some((v) => v !== null);
  const hasBaro = baro.some((v) => v !== null);
  if (!hasGps && !hasBaro) throw new Error('IGC file contains no altitude data');
  if (!hasBaro) {
    const g = fillSeries(times, gps, gps, 0);
    return { gpsAlt: g, pressureAlt: g, hasBaro };
  }
  if (!hasGps) {
    const b = fillSeries(times, baro, baro, 0);
    return { gpsAlt: b, pressureAlt: b, hasBaro };
  }
  const diffs: number[] = [];
  gps.forEach((g, i) => {
    const b = baro[i];
    if (g !== null && b !== null && b !== undefined) diffs.push(g - b);
  });
  const gpsMinusBaro = diffs.length ? median(diffs) : 0;
  return {
    gpsAlt: fillSeries(times, gps, baro, gpsMinusBaro),
    pressureAlt: fillSeries(times, baro, gps, -gpsMinusBaro),
    hasBaro,
  };
}

function fillSeries(
  times: number[],
  series: (number | null)[],
  other: (number | null)[],
  otherOffset: number,
): number[] {
  const out: number[] = new Array(series.length);
  let prev = -1; // index of the previous known value
  for (let i = 0; i < series.length; i++) {
    const v = series[i];
    if (v !== null && v !== undefined) {
      out[i] = v;
      prev = i;
      continue;
    }
    let next = i + 1;
    while (next < series.length && (series[next] === null || series[next] === undefined)) next++;
    if (prev >= 0 && next < series.length) {
      const t = (times[i]! - times[prev]!) / (times[next]! - times[prev]!);
      out[i] = series[prev]! + (series[next]! - series[prev]!) * t;
    } else {
      const o = other[i];
      const nearest = prev >= 0 ? series[prev]! : series[next]!;
      out[i] = o !== null && o !== undefined ? o + otherOffset : nearest;
    }
  }
  return out;
}

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/**
 * Time-windowed central differences: for each fix use the earliest/latest fixes
 * within ±2.5 s, but always at least one neighbour on each side, so the result
 * is robust to 1–5 s logging intervals.
 */
function deriveKinematics(fixes: Fix[], alt: number[]): void {
  const n = fixes.length;
  if (n < 2) return;
  let lo = 0;
  let hi = 0;
  let prevHeading = 0;
  let firstHeadingIdx = -1;
  for (let i = 0; i < n; i++) {
    const t = fixes[i]!.time;
    while (fixes[lo]!.time < t - SMOOTH_HALF_WINDOW_MS) lo++;
    while (hi + 1 < n && fixes[hi + 1]!.time <= t + SMOOTH_HALF_WINDOW_MS) hi++;
    const ai = lo === i && i > 0 ? i - 1 : lo;
    const bi = hi === i && i < n - 1 ? i + 1 : hi;
    const a = fixes[ai]!;
    const b = fixes[bi]!;
    const dt = (b.time - a.time) / 1000;
    const f = fixes[i]!;
    if (dt <= 0) continue;
    const dist = distanceM(a.lat, a.lon, b.lat, b.lon);
    f.vario = (alt[bi]! - alt[ai]!) / dt;
    f.speed = dist / dt;
    if (dist >= MIN_HEADING_DISTANCE_M) {
      f.heading = bearingDeg(a.lat, a.lon, b.lat, b.lon);
      if (firstHeadingIdx < 0) firstHeadingIdx = i;
    } else f.heading = prevHeading;
    prevHeading = f.heading;
  }
  // before the first movement (pilot standing on launch) use the launch direction
  for (let i = 0; i < firstHeadingIdx; i++) fixes[i]!.heading = fixes[firstHeadingIdx]!.heading;
}

/** Index of the last fix at or before `time`, clamped to the flight. */
export function indexAtTime(flight: Flight, time: number): number {
  const { fixes } = flight;
  if (time <= fixes[0]!.time) return 0;
  if (time >= fixes[fixes.length - 1]!.time) return fixes.length - 1;
  let lo = 0;
  let hi = fixes.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (fixes[mid]!.time <= time) lo = mid;
    else hi = mid;
  }
  return lo;
}

export interface FlightSample {
  time: number;
  index: number;
  lat: number;
  lon: number;
  gpsAlt: number;
  pressureAlt: number;
  vario: number;
  speed: number;
  heading: number;
}

/** Linearly interpolated flight state at an arbitrary time. */
export function sampleFlight(flight: Flight, time: number): FlightSample {
  const i = indexAtTime(flight, time);
  const a = flight.fixes[i]!;
  const b = flight.fixes[Math.min(i + 1, flight.fixes.length - 1)]!;
  const span = b.time - a.time;
  const t = span > 0 ? Math.min(1, Math.max(0, (time - a.time) / span)) : 0;
  const lerp = (x: number, y: number) => x + (y - x) * t;
  return {
    time: Math.min(Math.max(time, flight.startTime), flight.endTime),
    index: i,
    lat: lerp(a.lat, b.lat),
    lon: lerp(a.lon, b.lon),
    gpsAlt: lerp(a.gpsAlt, b.gpsAlt),
    pressureAlt: lerp(a.pressureAlt, b.pressureAlt),
    vario: lerp(a.vario, b.vario),
    speed: lerp(a.speed, b.speed),
    heading: lerpAngleDeg(a.heading, b.heading, t),
  };
}
