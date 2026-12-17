import { catmullRom, splineTrack } from './track-spline';

const dist = (a: number[], b: number[]) => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, (a[2] ?? 0) - (b[2] ?? 0));

/** Distance from p to the polyline. */
function distToPolyline(p: number[], line: number[][]): number {
  let best = Infinity;
  for (let k = 1; k < line.length; k++) {
    const a = line[k - 1]!;
    const b = line[k]!;
    const ab = [b[0]! - a[0]!, b[1]! - a[1]!, b[2]! - a[2]!];
    const len2 = ab[0]! ** 2 + ab[1]! ** 2 + ab[2]! ** 2;
    const t = len2 > 0 ? Math.max(0, Math.min(1, ((p[0]! - a[0]!) * ab[0]! + (p[1]! - a[1]!) * ab[1]! + (p[2]! - a[2]!) * ab[2]!) / len2)) : 0;
    best = Math.min(best, dist(p, [a[0]! + ab[0]! * t, a[1]! + ab[1]! * t, a[2]! + ab[2]! * t]));
  }
  return best;
}

// thermal circle: radius 50 m, one fix per second at ~10 m/s, climbing slowly
const R = 50;
const N = 120;
const circle = Array.from({ length: N }, (_, i) => {
  const a = (i * 10) / R;
  return [R * Math.cos(a), R * Math.sin(a), i * 0.5];
});
const circleTimes = circle.map((_, i) => i * 1000);
const everyThird = circle.map((_, i) => i).filter((i) => i % 3 === 0 || i === N - 1);

describe('catmullRom (centripetal)', () => {
  it('passes through the inner control points at t = 0 and t = 1', () => {
    const p = [[0, 0, 0], [10, 0, 0], [20, 5, 0], [25, 20, 0]];
    expect(catmullRom(p[0]!, p[1]!, p[2]!, p[3]!, 0)).toEqual(p[1]);
    const end = catmullRom(p[0]!, p[1]!, p[2]!, p[3]!, 1);
    expect(dist(end, p[2]!)).toBeLessThan(1e-9);
  });

  it('stays finite for coincident control points', () => {
    const q = catmullRom([0, 0, 0], [0, 0, 0], [0, 0, 0], [5, 0, 0], 0.5);
    expect(q.every(Number.isFinite)).toBe(true);
  });
});

describe('splineTrack', () => {
  it('passes through every kept point and keeps their times', () => {
    const { line } = splineTrack(circle, circleTimes, everyThird);
    for (const i of everyThird) {
      const s = line.find((v) => v.time === circleTimes[i]);
      expect(s).toBeDefined();
      expect(dist(s!.p, circle[i]!)).toBeLessThan(1e-9);
      expect(s!.fix).toBeCloseTo(i, 9);
    }
  });

  it('draws a thinned-out thermal circle round, not as a polygon', () => {
    const { line } = splineTrack(circle, circleTimes, everyThird);
    // (the first and last segments use mirrored end points and are not part of the circle)
    const interior = line.filter((v) => v.fix >= 3 && v.fix <= everyThird[everyThird.length - 3]!);
    for (const v of interior) expect(Math.abs(Math.hypot(v.p[0]!, v.p[1]!) - R)).toBeLessThan(0.3);
    // ≤ 4° of turn per drawn segment
    expect(line.length).toBeGreaterThan((N * 10) / R / ((4 * Math.PI) / 180));
  });

  it('keeps a straight glide at its kept points only', () => {
    const pts = Array.from({ length: 50 }, (_, i) => [i * 10, 0, 1000 - i]);
    const { line } = splineTrack(pts, pts.map((_, i) => i * 1000), [0, 49]);
    expect(line).toHaveLength(2);
  });

  it('makes no overshoot loops on sharp turns', () => {
    // hairpin with very uneven spacing: uniform Catmull-Rom would loop here
    const pts = [[0, 0, 0], [100, 0, 0], [101, 2, 0], [0, 3, 0], [-1, 40, 0]];
    const { line } = splineTrack(pts, pts.map((_, i) => i * 1000), [0, 1, 2, 3, 4]);
    for (let k = 0; k + 1 < pts.length; k++) {
      const a = pts[k]!;
      const b = pts[k + 1]!;
      const chord = [b[0]! - a[0]!, b[1]! - a[1]!];
      const seg = line.filter((v) => v.fix >= k && v.fix <= k + 1);
      // progress along the chord never reverses (no loop) …
      for (let j = 1; j < seg.length; j++) {
        const d = [seg[j]!.p[0]! - seg[j - 1]!.p[0]!, seg[j]!.p[1]! - seg[j - 1]!.p[1]!];
        expect(d[0]! * chord[0]! + d[1]! * chord[1]!).toBeGreaterThanOrEqual(-1e-9);
      }
      // … and the bulge stays small compared with the segment
      for (const v of seg) expect(distToPolyline(v.p, [a, b])).toBeLessThan(0.5 * dist(a, b) + 1e-9);
    }
  });

  it('gives the glider every fix and the subdivisions, on the drawn curve, in time order', () => {
    const { line, glider } = splineTrack(circle, circleTimes, everyThird);
    for (let k = 1; k < glider.length; k++) expect(glider[k]!.time).toBeGreaterThan(glider[k - 1]!.time);
    for (const t of circleTimes) expect(glider.some((g) => g.time === t)).toBe(true);
    const linePts = line.map((v) => v.p);
    // never cuts the corners of the drawn line
    for (const g of glider) expect(distToPolyline(g.p, linePts)).toBeLessThan(0.15);
  });

  it('places the glider at the right spot along a long segment between short ones', () => {
    // straight line, 1 m per fix; kept points 0, 2, 50, 52: the 48 m segment sits between 2 m ones
    const pts = Array.from({ length: 53 }, (_, i) => [i, 0, 0]);
    const t = pts.map((_, i) => i * 1000);
    const { glider } = splineTrack(pts, t, [0, 2, 50, 52]);
    for (const g of glider.filter((v) => Number.isInteger(v.fix))) expect(Math.abs(g.p[0]! - g.fix)).toBeLessThan(0.3);
  });

  it('interpolates time and the fractional fix index along a segment', () => {
    const pts = [[0, 0, 0], [10, 0, 0], [30, 0, 0], [40, 0, 0]];
    const { glider } = splineTrack(pts, [0, 1000, 3000, 4000], [0, 3]);
    const at = (t: number) => glider.find((g) => g.time === t)!;
    expect(at(1000).fix).toBeCloseTo(1, 9);
    expect(at(1000).p[0]).toBeCloseTo(10, 6);
    expect(at(3000).p[0]).toBeCloseTo(30, 6);
  });
});
