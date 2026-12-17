/**
 * Smooth track curve: a centripetal Catmull-Rom spline through the kept
 * (simplified) track points, subdivided by turn angle and length, so thermal
 * circles look round while straight glides stay a single segment. The glider
 * gets samples on the same spline (every fix plus the subdivisions), so it
 * never cuts the corners of the drawn line. Pure.
 */

export interface CurveSample {
  /** Position (any 3D Cartesian frame, metres). */
  p: number[];
  /** Flight time (ms). */
  time: number;
  /** Fractional fix index (for colours etc.). */
  fix: number;
}

export interface SplineOptions {
  /** Maximum change of direction per drawn segment (degrees). */
  maxTurnDeg?: number;
  /** Maximum distance (m) between the drawn chord and the curve, roughly. */
  maxSagittaM?: number;
  /** Upper bound of subdivisions per segment. */
  maxDivisions?: number;
}

/** Minimum samples per segment for the arc-length table. */
const ARC_STEPS = 16;
const ALPHA = 0.5; // centripetal: no cusps or self-intersections within a segment
const MIN_KNOT = 1e-6;

/**
 * Centripetal Catmull-Rom point between p1 (u = 0) and p2 (u = 1), with p0 and
 * p3 as the neighbouring control points (Barry–Goldman pyramid).
 */
export function catmullRom(p0: number[], p1: number[], p2: number[], p3: number[], u: number): number[] {
  if (u <= 0) return [...p1];
  if (u >= 1) return [...p2];
  const t0 = 0;
  const t1 = t0 + Math.max(Math.pow(dist(p0, p1), ALPHA), MIN_KNOT);
  const t2 = t1 + Math.max(Math.pow(dist(p1, p2), ALPHA), MIN_KNOT);
  const t3 = t2 + Math.max(Math.pow(dist(p2, p3), ALPHA), MIN_KNOT);
  const t = t1 + u * (t2 - t1);
  const out = new Array<number>(p1.length);
  for (let d = 0; d < p1.length; d++) {
    const a1 = ((t1 - t) * p0[d]! + (t - t0) * p1[d]!) / (t1 - t0);
    const a2 = ((t2 - t) * p1[d]! + (t - t1) * p2[d]!) / (t2 - t1);
    const a3 = ((t3 - t) * p2[d]! + (t - t2) * p3[d]!) / (t3 - t2);
    const b1 = ((t2 - t) * a1 + (t - t0) * a2) / (t2 - t0);
    const b2 = ((t3 - t) * a2 + (t - t1) * a3) / (t3 - t1);
    out[d] = ((t2 - t) * b1 + (t - t1) * b2) / (t2 - t1);
  }
  return out;
}

/**
 * Spline through `points[keep[k]]` (keep: sorted indices, first and last
 * included). `line`: the kept points plus subdivisions, for drawing.
 * `glider`: every fix and every subdivision on the same curve, strictly
 * increasing in time, for the moving glider.
 */
export function splineTrack(
  points: number[][],
  times: number[],
  keep: number[],
  opts: SplineOptions = {},
): { line: CurveSample[]; glider: CurveSample[] } {
  const maxTurn = ((opts.maxTurnDeg ?? 4) * Math.PI) / 180;
  const maxSagitta = opts.maxSagittaM ?? 0.25;
  const maxDiv = opts.maxDivisions ?? 24;
  const line: CurveSample[] = [];
  const glider: CurveSample[] = [];
  const pushGlider = (s: CurveSample) => {
    const last = glider[glider.length - 1];
    if (!last || s.time > last.time) glider.push(s);
  };
  if (keep.length === 0) return { line, glider };
  if (keep.length === 1) {
    const i = keep[0]!;
    const s = { p: [...points[i]!], time: times[i]!, fix: i };
    return { line: [s], glider: [s] };
  }

  for (let k = 0; k + 1 < keep.length; k++) {
    const a = keep[k]!;
    const b = keep[k + 1]!;
    const p1 = points[a]!;
    const p2 = points[b]!;
    const p0 = k > 0 ? points[keep[k - 1]!]! : mirror(p1, p2);
    const p3 = k + 2 < keep.length ? points[keep[k + 2]!]! : mirror(p2, p1);

    // parameter of every fix a..b along the segment: share of the path length
    const cum = [0];
    for (let i = a + 1; i <= b; i++) cum.push(cum[cum.length - 1]! + dist(points[i - 1]!, points[i]!));
    const total = cum[cum.length - 1]!;
    const uOf = (j: number) => (total > 0 ? cum[j]! / total : j / (b - a));
    const at = (u: number): { time: number; fix: number } => {
      let j = 0;
      while (j + 1 < b - a && uOf(j + 1) < u) j++;
      const u0 = uOf(j);
      const u1 = uOf(j + 1);
      const f = u1 > u0 ? Math.min(1, Math.max(0, (u - u0) / (u1 - u0))) : 0;
      return { time: times[a + j]! + (times[a + j + 1]! - times[a + j]!) * f, fix: a + j + f };
    };

    const n = divisions(p0, p1, p2, p3, maxTurn, maxSagitta, maxDiv);
    const arc = arcTable(p0, p1, p2, p3, Math.max(ARC_STEPS, 4 * n));
    if (k === 0) line.push({ p: [...p1], time: times[a]!, fix: a });
    const subs: CurveSample[] = [];
    for (let j = 1; j < n; j++) {
      const u = j / n;
      subs.push({ p: catmullRom(p0, p1, p2, p3, u), ...at(arc.fractionAt(u)) });
    }
    line.push(...subs, { p: [...p2], time: times[b]!, fix: b });

    // glider: fixes a..b-1 at their parameter, merged with the subdivisions
    let s = 0;
    for (let i = a; i < b; i++) {
      // the fix sits at the same share of the path length on the spline
      const u = arc.paramAt(uOf(i - a));
      while (s < subs.length && (s + 1) / n < u) pushGlider(subs[s++]!);
      pushGlider({ p: catmullRom(p0, p1, p2, p3, u), time: times[i]!, fix: i });
    }
    while (s < subs.length) pushGlider(subs[s++]!);
  }
  const last = keep[keep.length - 1]!;
  pushGlider({ p: [...points[last]!], time: times[last]!, fix: last });
  return { line, glider };
}

/**
 * Arc length along a segment, tabulated at `steps` parameter values, to map
 * between the spline parameter and the share of the segment's length (the
 * centripetal parameter is not proportional to arc length).
 */
function arcTable(p0: number[], p1: number[], p2: number[], p3: number[], steps: number) {
  const len = [0];
  let prev = p1;
  for (let j = 1; j <= steps; j++) {
    const q = catmullRom(p0, p1, p2, p3, j / steps);
    len.push(len[j - 1]! + dist(prev, q));
    prev = q;
  }
  const total = len[steps]!;
  return {
    /** Share of the length at parameter u. */
    fractionAt(u: number): number {
      if (total <= 0) return u;
      const x = Math.min(steps, Math.max(0, u * steps));
      const j = Math.min(steps - 1, Math.floor(x));
      return (len[j]! + (len[j + 1]! - len[j]!) * (x - j)) / total;
    },
    /** Parameter at a share `q` of the length. */
    paramAt(q: number): number {
      if (total <= 0) return q;
      const target = Math.min(1, Math.max(0, q)) * total;
      let j = 0;
      while (j + 1 < steps && len[j + 1]! < target) j++;
      const span = len[j + 1]! - len[j]!;
      return (j + (span > 0 ? (target - len[j]!) / span : 0)) / steps;
    },
  };
}

/** Subdivisions so each drawn piece turns ≤ maxTurn and deviates ≤ maxSagitta. */
function divisions(
  p0: number[],
  p1: number[],
  p2: number[],
  p3: number[],
  maxTurn: number,
  maxSagitta: number,
  maxDiv: number,
): number {
  const tin = sub(p2, p0);
  const tout = sub(p3, p1);
  const lin = norm(tin);
  const lout = norm(tout);
  if (lin === 0 || lout === 0) return 1;
  let cos = 0;
  for (let d = 0; d < tin.length; d++) cos += (tin[d]! * tout[d]!) / (lin * lout);
  const turn = Math.acos(Math.min(1, Math.max(-1, cos)));
  const len = dist(p1, p2);
  // sagitta of an arc of length L turning θ: ≈ L·θ/8, per piece (L/n)·(θ/n)/8
  const byTurn = Math.ceil(turn / maxTurn);
  const bySagitta = Math.ceil(Math.sqrt((len * turn) / (8 * maxSagitta)));
  return Math.min(maxDiv, Math.max(1, byTurn, bySagitta));
}

function mirror(p: number[], q: number[]): number[] {
  return p.map((v, d) => 2 * v - q[d]!);
}

function sub(a: number[], b: number[]): number[] {
  return a.map((v, d) => v - b[d]!);
}

function norm(a: number[]): number {
  let s = 0;
  for (const v of a) s += v * v;
  return Math.sqrt(s);
}

function dist(a: number[], b: number[]): number {
  let s = 0;
  for (let d = 0; d < a.length; d++) s += (a[d]! - b[d]!) ** 2;
  return Math.sqrt(s);
}
