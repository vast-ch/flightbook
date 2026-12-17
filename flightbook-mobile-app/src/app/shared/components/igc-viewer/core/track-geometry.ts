/**
 * Pure helpers to prepare the rendered track geometry. Smoothing removes GPS
 * jitter. Douglas-Peucker simplification removes nearly collinear vertices.
 * Together they avoid the long "spike" joins Cesium draws when a noisy polyline
 * is seen end-on (consecutive segments almost reverse in screen space). They
 * also reduce the vertex count.
 */

/**
 * Moving average over a centred time window. The window shrinks symmetrically
 * near the ends, so the endpoints and linear motion stay unchanged.
 */
export function smoothPoints(
  points: number[][],
  times: number[],
  halfWindowMs: number,
  keepRaw: (i: number) => boolean = () => false,
): number[][] {
  const n = points.length;
  const out: number[][] = new Array(n);
  let lo = 0;
  let hi = 0;
  for (let i = 0; i < n; i++) {
    const t = times[i]!;
    const half = Math.min(halfWindowMs, t - times[0]!, times[n - 1]! - t);
    while (times[lo]! < t - half) lo++;
    while (lo > 0 && times[lo - 1]! >= t - half) lo--;
    if (hi < i) hi = i;
    while (hi + 1 < n && times[hi + 1]! <= t + half) hi++;
    while (times[hi]! > t + half) hi--;
    if (keepRaw(i)) {
      out[i] = [...points[i]!];
      continue;
    }
    const dims = points[i]!.length;
    const sum = new Array<number>(dims).fill(0);
    for (let k = lo; k <= hi; k++) for (let d = 0; d < dims; d++) sum[d]! += points[k]![d]!;
    out[i] = sum.map((v) => v / (hi - lo + 1));
  }
  return out;
}

/**
 * Douglas-Peucker in any dimension: indices of the points to keep (always the
 * first, the last and `mustKeep`) so that no dropped point is farther than `tolerance`
 * from the simplified line.
 */
export function simplifyIndices(points: number[][], tolerance: number, mustKeep: number[] = []): number[] {
  const n = points.length;
  if (n <= 2) return Array.from({ length: n }, (_, i) => i);
  const keep = new Uint8Array(n);
  keep[0] = keep[n - 1] = 1;
  for (const i of mustKeep) if (i >= 0 && i < n) keep[i] = 1;
  // simplify each stretch between two mandatory points independently
  const fixed: number[] = [];
  keep.forEach((k, i) => k && fixed.push(i));
  const stack: [number, number][] = [];
  for (let k = 1; k < fixed.length; k++) stack.push([fixed[k - 1]!, fixed[k]!]);
  const tol2 = tolerance * tolerance;
  while (stack.length) {
    const [a, b] = stack.pop()!;
    let maxD = -1;
    let maxI = -1;
    for (let i = a + 1; i < b; i++) {
      const d = distToSegment2(points[i]!, points[a]!, points[b]!);
      if (d > maxD) {
        maxD = d;
        maxI = i;
      }
    }
    if (maxI >= 0 && maxD > tol2) {
      keep[maxI] = 1;
      stack.push([a, maxI], [maxI, b]);
    }
  }
  const out: number[] = [];
  keep.forEach((k, i) => k && out.push(i));
  return out;
}

/** Squared distance from p to the segment ab. */
function distToSegment2(p: number[], a: number[], b: number[]): number {
  let ab2 = 0;
  let apab = 0;
  for (let d = 0; d < p.length; d++) {
    const ab = b[d]! - a[d]!;
    ab2 += ab * ab;
    apab += (p[d]! - a[d]!) * ab;
  }
  const t = ab2 > 0 ? Math.min(1, Math.max(0, apab / ab2)) : 0;
  let dist2 = 0;
  for (let d = 0; d < p.length; d++) {
    const v = p[d]! - (a[d]! + (b[d]! - a[d]!) * t);
    dist2 += v * v;
  }
  return dist2;
}
