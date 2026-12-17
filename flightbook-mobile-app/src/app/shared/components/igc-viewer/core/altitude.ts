/**
 * Terrain sampling plan, GPS datum offset and ground profile.
 * Pure: the actual terrain lookup is injected as a `TerrainSampler`.
 */

export const DATUM_FALLBACK_M = 50;
export const DATUM_MIN_M = -100;
export const DATUM_MAX_M = 150;
export const MAX_TERRAIN_SAMPLES = 1500;
export const TAKEOFF_FIXES = 10;
/** Launch = first fix of ground speed above this for LAUNCH_MIN_DURATION_MS. */
export const LAUNCH_MIN_SPEED_MS = 4;
export const LAUNCH_MIN_DURATION_MS = 10_000;
/** On-ground fixes used for the datum: at most this long before launch. */
export const PRE_LAUNCH_WINDOW_MS = 30_000;
/** Landing = the recording ends with at least this long at or below launch speed… */
export const LANDING_MIN_DURATION_MS = 10_000;
/** …and staying level: altitude range at most this over LANDING_WINDOW_MS. */
export const LANDING_LEVEL_RANGE_M = 8;
export const LANDING_WINDOW_MS = 30_000;
/** Touchdown = first slow fix within this of the settled (median) landing altitude. */
export const LANDING_SETTLE_M = 2;
/** A launch→landing offset change beyond this is implausible: the landing is ignored. */
export const MAX_DRIFT_M = 300;
/** GPS and pressure altitude are compared only if they disagree by more than this… */
export const SERIES_DISAGREEMENT_M = 100;
/** …and the pressure altitude must drift at least this much less to be chosen. */
export const SERIES_MARGIN_M = 10;
/** Altitude-proportional drift model when launch and landing are at least this far apart (m)… */
export const SCALE_MIN_ALT_DIFF_M = 300;
/** …with the scale factor k clamped to this range. */
export const SCALE_MIN = 0.9;
export const SCALE_MAX = 1.15;
/** In-flight terrain clearance: the track stays this far above the precise terrain… */
export const CLEARANCE_MARGIN_M = 3;
/** …the margin ramps up from 0 over this long after launch / before landing… */
export const CLEARANCE_RAMP_MS = 30_000;
/** …a needed lift is spread over ±this (max-filter)… */
export const CLEARANCE_SPREAD_MS = 30_000;
/** …and smoothed over ±this (≤ spread, so the lift never falls short). */
export const CLEARANCE_SMOOTH_MS = 20_000;
/** Precise terrain is sampled where the coarse height above ground is below this… */
export const CLEARANCE_CANDIDATE_AGL_M = 150;
/** …about every this often… */
export const CLEARANCE_STEP_MS = 2_000;
/** …but at most this many points (the lowest ones first). */
export const MAX_CLEARANCE_SAMPLES = 4000;
/** Precise terrain samples spread over the on-ground stretch before launch. */
export const PRE_LAUNCH_GROUND_SAMPLES = 30;

export interface LatLon {
  lat: number;
  lon: number;
}

/** Returns terrain heights (m, same reference as the rendered globe) for positions. */
export type TerrainSampler = (positions: LatLon[]) => Promise<number[]>;

export interface TerrainSamplers {
  /** Fast sampling at a fixed, moderate level of detail, for the whole profile. */
  profile: TerrainSampler;
  /** Most detailed sampling, used only for the few takeoff fixes (datum offset). */
  precise: TerrainSampler;
}

export interface AltitudeInput {
  times: number[];
  positions: LatLon[];
  gpsAlt: number[];
  /** Pressure altitude, if the logger has a barometer; may be drawn instead of GPS. */
  baroAlt?: number[];
  /** IGC fix validity ('A' = 3D fix); only valid fixes define the fallback datum. */
  valid: boolean[];
  /** Ground speed per fix (m/s), used to detect the launch. */
  speed: number[];
}

export type AltitudeSeries = 'gps' | 'baro';
/** How the datum offset changes between launch and landing. */
export type DriftModel = 'constant' | 'time' | 'scale';

export interface AltitudeProfile {
  /** Added to the drawn altitude series at launch to put the takeoff on the terrain. */
  offset: number;
  /** True if the measured offset was outside [−100, +150] m and got clamped. */
  offsetClamped: boolean;
  /** Offset estimated from the on-ground fixes before any lift. */
  baseOffset: number;
  /** Metres added to the base offset to keep the takeoff above the terrain. */
  lift: number;
  /** Fix index of the detected launch, 0 for a recording that starts in the air, null if none. */
  launchIndex: number | null;
  /** Fix index of the detected landing (touchdown), null if none. */
  landingIndex: number | null;
  /** Offset at the landing (the offset is linear in time from launch to landing), null if none. */
  landingOffset: number | null;
  /** Offset of every fix. */
  offsets: number[];
  /** Altitude series that is drawn ('gps' unless the pressure altitude tracks the terrain clearly better). */
  series: AltitudeSeries;
  /** Drift model used between launch and landing. */
  model: DriftModel;
  /** Scale factor k of the 'scale' model (null otherwise). */
  scale: number | null;
  /** True if k had to be clamped to [0.9, 1.15]. */
  scaleClamped: boolean;
  /** Terrain-clearance lift per fix (included in `offsets`). */
  clearance: number[];
  /** Number of fixes lifted over terrain in flight, and the largest lift (m). */
  liftedFixes: number;
  maxClearanceLift: number;
  /** Number of precise terrain samples taken. */
  preciseSamples: number;
  /** Change of the datum offset from launch to landing per series (m), null if unknown. */
  drift: { gps: number | null; baro: number | null };
  /** Terrain height under every fix (globe reference), NaN if unavailable. */
  terrain: number[];
  /** Terrain in the reference of the drawn series (terrain − offsets[i]), for the chart and AGL. */
  ground: number[];
  /** Height used to draw each fix (series altitude + offsets[i]). */
  renderHeight: number[];
}

/**
 * Datum offset = median(terrain − gpsAlt) over the first `takeoffCount` fixes
 * where both values are finite, clamped to [−100, +150] m; 50 m if none.
 */
export function datumOffset(
  terrain: number[],
  gpsAlt: number[],
  takeoffCount = TAKEOFF_FIXES,
): number {
  return datumOffsetInfo(terrain, gpsAlt, takeoffCount).offset;
}

/** Like `datumOffset`, but also reports whether the clamp had to be applied. */
export function datumOffsetInfo(
  terrain: number[],
  gpsAlt: number[],
  takeoffCount = TAKEOFF_FIXES,
): { offset: number; clamped: boolean } {
  const diffs: number[] = [];
  const n = Math.min(terrain.length, gpsAlt.length);
  for (let i = 0; i < n && diffs.length < takeoffCount; i++) {
    const d = terrain[i]! - gpsAlt[i]!;
    if (Number.isFinite(d)) diffs.push(d);
  }
  if (diffs.length === 0) return { offset: DATUM_FALLBACK_M, clamped: false };
  const raw = median(diffs);
  const offset = Math.min(DATUM_MAX_M, Math.max(DATUM_MIN_M, raw));
  return { offset, clamped: offset !== raw };
}

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/**
 * Index of the launch: the first fix from which the ground speed stays above
 * `minSpeed` for at least `minDurationMs`. 0 means the recording starts in
 * the air (or during the launch run); null means no sustained movement.
 */
export function detectLaunch(
  times: number[],
  speed: number[],
  minSpeed = LAUNCH_MIN_SPEED_MS,
  minDurationMs = LAUNCH_MIN_DURATION_MS,
): number | null {
  let runStart = -1;
  for (let i = 0; i < times.length; i++) {
    if (speed[i]! > minSpeed) {
      if (runStart < 0) runStart = i;
      if (times[i]! - times[runStart]! >= minDurationMs) return runStart;
    } else runStart = -1;
  }
  return null;
}

/** On-ground fixes just before launch (last `maxFixes` within the window) plus the launch fix. */
export function preLaunchIndices(
  times: number[],
  launch: number,
  maxFixes = TAKEOFF_FIXES,
  windowMs = PRE_LAUNCH_WINDOW_MS,
): number[] {
  const out: number[] = [];
  for (let i = launch - 1; i >= 0 && out.length < maxFixes; i--) {
    if (times[i]! <= times[launch]! - windowMs) break;
    out.unshift(i);
  }
  out.push(launch);
  return out;
}

/**
 * Raise `offset` so that no fix (gps + offset) is below its terrain: by the
 * largest deficit plus `margin`. No upper limit. NaN terrain is ignored.
 */
export function liftOffset(
  offset: number,
  terrain: number[],
  gpsAlt: number[],
  margin: number,
): { offset: number; lift: number } {
  let deficit = 0;
  for (let i = 0; i < terrain.length; i++) {
    const d = terrain[i]! - (gpsAlt[i]! + offset);
    if (Number.isFinite(d) && d > deficit) deficit = d;
  }
  if (deficit <= 0) return { offset, lift: 0 };
  return { offset: offset + deficit + margin, lift: deficit + margin };
}

/** First `count` valid fixes (falls back to the first `count` fixes if none is valid). */
export function takeoffIndices(valid: boolean[], count = TAKEOFF_FIXES): number[] {
  const out: number[] = [];
  for (let i = 0; i < valid.length && out.length < count; i++) if (valid[i]) out.push(i);
  if (out.length > 0) return out;
  return Array.from({ length: Math.min(count, valid.length) }, (_, i) => i);
}

/** Evenly spaced fix indices (at most `max`), always including the first and last fix. */
export function downsampleIndices(n: number, max = MAX_TERRAIN_SAMPLES): number[] {
  if (n <= max) return Array.from({ length: n }, (_, i) => i);
  const out: number[] = [];
  for (let k = 0; k < max; k++) {
    const idx = Math.round(((n - 1) * k) / (max - 1));
    if (out.length === 0 || idx > out[out.length - 1]!) out.push(idx);
  }
  return out;
}

/** Linear interpolation (by time) of values sampled at `indices` onto every fix. */
export function interpolateOnto(indices: number[], values: number[], times: number[]): number[] {
  const st: number[] = [];
  const sv: number[] = [];
  indices.forEach((idx, k) => {
    const v = values[k]!;
    if (Number.isFinite(v)) {
      st.push(times[idx]!);
      sv.push(v);
    }
  });
  if (st.length === 0) return times.map(() => Number.NaN);
  const out: number[] = new Array(times.length);
  let j = 0;
  for (let i = 0; i < times.length; i++) {
    const t = times[i]!;
    while (j + 1 < st.length && st[j + 1]! <= t) j++;
    if (t <= st[0]!) out[i] = sv[0]!;
    else if (j + 1 >= st.length) out[i] = sv[sv.length - 1]!;
    else {
      const f = (t - st[j]!) / (st[j + 1]! - st[j]!);
      out[i] = sv[j]! + (sv[j + 1]! - sv[j]!) * f;
    }
  }
  return out;
}

/**
 * Touchdown fix, or null. Within the slow stretch that ends the recording
 * (ground speed ≤ `maxSpeed`), find the first fix from which the next
 * `levelWindowMs` stay level (altitude range ≤ `levelRangeM`) with at least
 * `minDurationMs` of recording left; then step to the first fix within
 * LANDING_SETTLE_M of that window's median altitude (past the final flare).
 * Slow flight into a headwind keeps changing altitude, so it is no landing.
 */
export function detectLanding(
  times: number[],
  speed: number[],
  alt: number[],
  maxSpeed = LAUNCH_MIN_SPEED_MS,
  minDurationMs = LANDING_MIN_DURATION_MS,
  levelRangeM = LANDING_LEVEL_RANGE_M,
  levelWindowMs = LANDING_WINDOW_MS,
): number | null {
  const n = times.length;
  let start = n;
  while (start > 0 && speed[start - 1]! <= maxSpeed) start--;
  for (let i = start; i < n && times[n - 1]! - times[i]! >= minDurationMs; i++) {
    const level: number[] = [];
    for (let k = i; k < n && times[k]! - times[i]! <= levelWindowMs; k++) level.push(alt[k]!);
    if (Math.max(...level) - Math.min(...level) > levelRangeM) continue;
    const settled = median(level);
    for (let k = i; k < n; k++) if (Math.abs(alt[k]! - settled) <= LANDING_SETTLE_M) return k;
    return i;
  }
  return null;
}

/** The landing fix plus the on-ground fixes after it (first `maxFixes` within the window). */
export function postLandingIndices(
  times: number[],
  landing: number,
  maxFixes = TAKEOFF_FIXES,
  windowMs = PRE_LAUNCH_WINDOW_MS,
): number[] {
  const out = [landing];
  for (let i = landing + 1; i < times.length && out.length <= maxFixes; i++) {
    if (times[i]! >= times[landing]! + windowMs) break;
    out.push(i);
  }
  return out;
}

/**
 * Offset per fix: `launchOffset` up to the launch, then linear in time to
 * `landingOffset` at the landing and constant after it. Without a landing the
 * offset is constant.
 */
export function offsetsOverTime(
  times: number[],
  launch: number,
  launchOffset: number,
  landing: number | null,
  landingOffset: number | null,
): number[] {
  if (landing === null || landingOffset === null) return times.map(() => launchOffset);
  return times.map((t) => launchOffset + (landingOffset - launchOffset) * landingWeight(times, launch, landing, t));
}

/** 0 at (and before) the launch, 1 at (and after) the landing, linear in time between. */
function landingWeight(times: number[], launch: number, landing: number, t: number): number {
  const span = times[landing]! - times[launch]!;
  if (span <= 0) return t >= times[landing]! ? 1 : 0;
  return Math.min(1, Math.max(0, (t - times[launch]!) / span));
}

/**
 * Which altitude series to draw. GPS by default; when GPS and pressure altitude
 * disagree by more than `minDisagreementM`, the one whose datum offset changes
 * less between launch and landing (the drift) tracks the terrain better. The
 * pressure altitude must win by `marginM`, so near-ties keep GPS.
 */
export function chooseAltitudeSeries(
  c: { disagreement: number; gpsDrift: number | null; baroDrift: number | null },
  minDisagreementM = SERIES_DISAGREEMENT_M,
  marginM = SERIES_MARGIN_M,
): AltitudeSeries {
  if (!(c.disagreement > minDisagreementM) || c.gpsDrift === null || c.baroDrift === null) return 'gps';
  return c.baroDrift + marginM < c.gpsDrift ? 'baro' : 'gps';
}

/** Scale factor k = (landingTrue − launchTrue) / (landingAlt − launchAlt), clamped. */
export function fitScale(
  launchAlt: number,
  launchTrue: number,
  landingAlt: number,
  landingTrue: number,
  min = SCALE_MIN,
  max = SCALE_MAX,
): { k: number; clamped: boolean } {
  const raw = (landingTrue - launchTrue) / (landingAlt - launchAlt);
  if (!Number.isFinite(raw)) return { k: 1, clamped: true };
  const k = Math.min(max, Math.max(min, raw));
  return { k, clamped: k !== raw };
}

/**
 * Drift model: altitude-proportional ('scale') when launch and landing differ
 * by at least `minDiffM` (a pressure-type error grows with the height above or
 * below the calibration point), linear in time ('time') when they are at a
 * similar height, and constant without a landing.
 */
export function chooseDriftModel(
  launchAlt: number,
  landingAlt: number | null,
  minDiffM = SCALE_MIN_ALT_DIFF_M,
): DriftModel {
  if (landingAlt === null || !Number.isFinite(landingAlt) || !Number.isFinite(launchAlt)) return 'constant';
  return Math.abs(launchAlt - landingAlt) >= minDiffM ? 'scale' : 'time';
}

/**
 * Offset per fix for a drift model. 'scale': corrected = launchTrue +
 * (alt − launchAlt)·k, plus whatever is left at the landing (when k was
 * clamped) blended in linearly in time, so both ends stay pinned.
 */
export function driftOffsets(a: {
  times: number[];
  alt: number[];
  launch: number;
  launchOffset: number;
  landing: number | null;
  landingOffset: number | null;
  model: DriftModel;
  k: number | null;
}): number[] {
  const { times, alt, launch, launchOffset, landing, landingOffset, model, k } = a;
  if (model === 'constant' || landing === null || landingOffset === null) return times.map(() => launchOffset);
  if (model === 'time' || k === null) return offsetsOverTime(times, launch, launchOffset, landing, landingOffset);
  const launchAlt = alt[launch]!;
  const launchTrue = launchAlt + launchOffset;
  const scaled = alt.map((v) => launchTrue + (v - launchAlt) * k - v);
  const residual = landingOffset - scaled[landing]!;
  return scaled.map((o, i) => o + residual * landingWeight(times, launch, landing, times[i]!));
}

/**
 * Lift per fix that keeps the track at least `marginM` above the terrain in
 * flight (strictly between `from` = launch and `to` = landing). The margin ramps
 * up from 0 over `rampMs` at both ends, so takeoff and touchdown stay on the
 * ground. The needed lift is spread with a max-filter over ±`spreadMs` and then
 * averaged over ±`smoothMs` (≤ spread, so it never falls short): the line rises
 * gently over a ridge. Towards launch and landing the spread part fades out
 * over `rampMs` (the actual need is always met). No lift outside (from, to).
 * NaN terrain is ignored.
 */
export function clearanceLift(
  times: number[],
  rendered: number[],
  terrain: number[],
  from: number,
  to: number,
  marginM = CLEARANCE_MARGIN_M,
  rampMs = CLEARANCE_RAMP_MS,
  spreadMs = CLEARANCE_SPREAD_MS,
  smoothMs = CLEARANCE_SMOOTH_MS,
): number[] {
  const n = times.length;
  const need = new Array<number>(n).fill(0);
  let any = false;
  for (let i = from + 1; i < to; i++) {
    const ramp = Math.min(1, (times[i]! - times[from]!) / rampMs, (times[to]! - times[i]!) / rampMs);
    const d = terrain[i]! + marginM * ramp - rendered[i]!;
    if (Number.isFinite(d) && d > 0) {
      need[i] = d;
      any = true;
    }
  }
  const out = new Array<number>(n).fill(0);
  if (!any) return out;

  // sliding maximum over ±spreadMs (monotonic deque)
  const spread = new Array<number>(n).fill(0);
  const dq: number[] = [];
  let head = 0;
  let next = 0;
  for (let i = 0; i < n; i++) {
    while (next < n && times[next]! <= times[i]! + spreadMs) {
      while (dq.length > head && need[dq[dq.length - 1]!]! <= need[next]!) dq.pop();
      dq.push(next++);
    }
    while (times[dq[head]!]! < times[i]! - spreadMs) head++;
    spread[i] = need[dq[head]!]!;
  }
  // moving average over ±smoothMs
  const prefix = [0];
  for (let i = 0; i < n; i++) prefix.push(prefix[i]! + spread[i]!);
  let lo = 0;
  let hi = 0;
  for (let i = 0; i < n; i++) {
    while (times[lo]! < times[i]! - smoothMs) lo++;
    if (hi < i) hi = i;
    while (hi + 1 < n && times[hi + 1]! <= times[i]! + smoothMs) hi++;
    if (i <= from || i >= to) continue;
    // fade the spread lift out towards launch and landing (but never below the real need)
    const taper = Math.min(1, (times[i]! - times[from]!) / rampMs, (times[to]! - times[i]!) / rampMs);
    out[i] = Math.max(need[i]!, taper * ((prefix[hi + 1]! - prefix[lo]!) / (hi - lo + 1)));
  }
  return out;
}

interface SeriesFit {
  /** Offset at launch (after lift and safety net). */
  launchOffset: number;
  baseOffset: number;
  clamped: boolean;
  lift: number;
  /** Offset at landing, null without a (plausible) landing. */
  landingOffset: number | null;
  landingBaseOffset: number | null;
  model: DriftModel;
  scale: number | null;
  scaleClamped: boolean;
  offsets: number[];
}

/**
 * Terrain under every fix and the datum offset over time.
 *
 * 1. Launch: detect it. A ground start uses median(terrain − altitude) over the
 *    on-ground fixes just before it plus the launch fix, clamped to
 *    [−100, +150] m, then lifted if the launch fix would still be underground
 *    (no upper limit). A recording that starts in the air pins its first fix to
 *    the terrain (no clamp). Without a launch, the first valid fixes are used.
 * 2. Landing: if the recording ends standing in a field, the offset there is
 *    median(terrain − altitude) over the landing fixes. Between launch and
 *    landing the drift model is altitude-proportional ('scale', when the two
 *    differ by ≥ 300 m: pressure-type errors grow with height) or linear in
 *    time ('time'); without a landing the offset is constant.
 * 3. When GPS and pressure altitude disagree by > 100 m, the series with less
 *    drift between launch and landing is drawn.
 * 4. Terrain clearance: wherever the coarse profile puts the track below
 *    150 m above ground, precise terrain is sampled (every ~2 s) and the track
 *    is lifted smoothly to stay ≥ 3 m above it in flight (ends pinned).
 */
export async function computeAltitudeProfile(
  input: AltitudeInput,
  samplers: TerrainSamplers,
): Promise<AltitudeProfile> {
  const { times, positions, gpsAlt, baroAlt, valid, speed } = input;
  const n = times.length;
  const launchIndex = detectLaunch(times, speed);
  const airborneStart = launchIndex === 0;
  const anchorIdx = launchIndex === null ? takeoffIndices(valid) : preLaunchIndices(times, launchIndex);
  const launchFix = launchIndex ?? anchorIdx[0] ?? 0;

  let landingIndex = launchIndex === null ? null : detectLanding(times, speed, gpsAlt);
  if (landingIndex !== null && landingIndex <= launchFix) landingIndex = null;
  const landingIdx = landingIndex === null ? [] : postLandingIndices(times, landingIndex);

  const profileIdx = downsampleIndices(n, MAX_TERRAIN_SAMPLES);
  // the whole on-ground stretch before launch is drawn from precise terrain too (≤ 30 samples)
  const groundIdx = launchIndex ? downsampleIndices(launchIndex + 1, PRE_LAUNCH_GROUND_SAMPLES) : [];
  const preciseIdx = [...new Set([...groundIdx, ...anchorIdx, launchFix, ...landingIdx])].sort((a, b) => a - b);
  const [profileValues, preciseValues] = await Promise.all([
    sampleOrNaN(samplers.profile, profileIdx.map((i) => positions[i]!)),
    sampleOrNaN(samplers.precise, preciseIdx.map((i) => positions[i]!)),
  ]);

  // merge: precise samples override/extend the coarse profile samples
  const merged = new Map<number, number>();
  profileIdx.forEach((idx, k) => merged.set(idx, profileValues[k]!));
  const addPrecise = (idx: number[], values: number[]) =>
    idx.forEach((i, k) => {
      const v = values[k]!;
      if (Number.isFinite(v)) merged.set(i, v);
    });
  addPrecise(preciseIdx, preciseValues);
  const terrainFromSamples = () => {
    const mergedIdx = [...merged.keys()].sort((a, b) => a - b);
    return interpolateOnto(
      mergedIdx,
      mergedIdx.map((i) => merged.get(i)!),
      times,
    );
  };
  let terrain = terrainFromSamples();

  const fit = (alt: number[]): SeriesFit => {
    let base: { offset: number; clamped: boolean };
    if (airborneStart) {
      const pin = terrain[0]! - alt[0]!;
      base = { offset: Number.isFinite(pin) ? pin : 0, clamped: false };
    } else {
      base = datumOffsetInfo(
        anchorIdx.map((i) => terrain[i]!),
        anchorIdx.map((i) => alt[i]!),
        anchorIdx.length,
      );
    }
    const atLaunch = liftOffset(base.offset, [terrain[launchFix]!], [alt[launchFix]!], 0);
    const launchOffset = atLaunch.offset;

    let landingBase: number | null = null;
    let landingOffset: number | null = null;
    if (landingIndex !== null) {
      const diffs = landingIdx.map((i) => terrain[i]! - alt[i]!).filter(Number.isFinite);
      if (diffs.length > 0) landingBase = median(diffs);
      if (landingBase !== null && Math.abs(landingBase - launchOffset) <= MAX_DRIFT_M) {
        landingOffset = liftOffset(landingBase, [terrain[landingIndex]!], [alt[landingIndex]!], 0).offset;
      } else landingBase = null;
    }
    const landing = landingOffset === null ? null : landingIndex;
    const model = chooseDriftModel(alt[launchFix]!, landing === null ? null : alt[landing]!);
    const scale =
      model === 'scale'
        ? fitScale(alt[launchFix]!, alt[launchFix]! + launchOffset, alt[landing!]!, alt[landing!]! + landingOffset!)
        : null;
    return {
      launchOffset,
      baseOffset: base.offset,
      clamped: base.clamped,
      lift: atLaunch.lift,
      landingOffset,
      landingBaseOffset: landingBase,
      model,
      scale: scale?.k ?? null,
      scaleClamped: scale?.clamped ?? false,
      offsets: driftOffsets({
        times,
        alt,
        launch: launchFix,
        launchOffset,
        landing,
        landingOffset,
        model,
        k: scale?.k ?? null,
      }),
    };
  };

  const gpsFit = fit(gpsAlt);
  let series: AltitudeSeries = 'gps';
  let chosen = gpsFit;
  let baroFit: SeriesFit | null = null;
  if (baroAlt && landingIndex !== null) {
    baroFit = fit(baroAlt);
    const disagreement = Math.max(
      Math.abs(gpsAlt[launchFix]! - baroAlt[launchFix]!),
      Math.abs(gpsAlt[landingIndex]! - baroAlt[landingIndex]!),
    );
    const drift = (f: SeriesFit) =>
      f.landingBaseOffset === null ? null : Math.abs(f.landingBaseOffset - f.baseOffset);
    series = chooseAltitudeSeries({ disagreement, gpsDrift: drift(gpsFit), baroDrift: drift(baroFit) });
    if (series === 'baro') chosen = baroFit;
  }
  const alt = series === 'baro' ? baroAlt! : gpsAlt;
  const landingFix = chosen.landingOffset === null ? null : landingIndex;
  const flightEnd = landingFix ?? n - 1;

  // terrain clearance: precise terrain where the coarse profile is close below the track
  const corrected = alt.map((a, i) => a + chosen.offsets[i]!);
  const preciseSet = new Set(preciseIdx);
  const candidates: { i: number; agl: number }[] = [];
  let nextTime = -Infinity;
  for (let i = launchFix + 1; i < flightEnd; i++) {
    const agl = corrected[i]! - terrain[i]!;
    if (!(agl < CLEARANCE_CANDIDATE_AGL_M) || preciseSet.has(i)) continue;
    if (times[i]! < nextTime) continue;
    candidates.push({ i, agl });
    nextTime = times[i]! + CLEARANCE_STEP_MS;
  }
  const clearIdx = candidates
    .sort((a, b) => a.agl - b.agl)
    .slice(0, MAX_CLEARANCE_SAMPLES)
    .map((c) => c.i)
    .sort((a, b) => a - b);
  if (clearIdx.length > 0) {
    addPrecise(clearIdx, await sampleOrNaN(samplers.precise, clearIdx.map((i) => positions[i]!)));
    terrain = terrainFromSamples();
  }
  const clearance = clearanceLift(times, corrected, terrain, launchFix, flightEnd);
  const offsets = chosen.offsets.map((o, i) => o + clearance[i]!);
  let liftedFixes = 0;
  let maxClearanceLift = 0;
  for (const v of clearance) {
    if (v > 0.05) liftedFixes++;
    maxClearanceLift = Math.max(maxClearanceLift, v);
  }

  return {
    offset: chosen.launchOffset,
    offsetClamped: chosen.clamped,
    baseOffset: chosen.baseOffset,
    lift: chosen.lift,
    launchIndex,
    landingIndex: landingFix,
    landingOffset: chosen.landingOffset,
    offsets,
    series,
    model: chosen.model,
    scale: chosen.scale,
    scaleClamped: chosen.scaleClamped,
    clearance,
    liftedFixes,
    maxClearanceLift,
    preciseSamples: preciseIdx.length + clearIdx.length,
    drift: {
      gps: gpsFit.landingBaseOffset === null ? null : gpsFit.landingBaseOffset - gpsFit.baseOffset,
      baro: baroFit?.landingBaseOffset == null ? null : baroFit.landingBaseOffset - baroFit.baseOffset,
    },
    terrain,
    ground: terrain.map((h, i) => h - offsets[i]!),
    renderHeight: alt.map((a, i) => a + offsets[i]!),
  };
}

async function sampleOrNaN(sampler: TerrainSampler, positions: LatLon[]): Promise<number[]> {
  try {
    return await sampler(positions);
  } catch (err) {
    console.warn('[igc-viewer] terrain sampling failed', err);
    return positions.map(() => Number.NaN);
  }
}
