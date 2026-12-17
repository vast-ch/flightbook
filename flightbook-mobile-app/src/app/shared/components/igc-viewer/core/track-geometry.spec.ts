import { simplifyIndices, smoothPoints } from './track-geometry';

describe('simplifyIndices (Douglas-Peucker)', () => {
  it('keeps only the endpoints of a straight line', () => {
    const pts = Array.from({ length: 50 }, (_, i) => [i * 10, 0, 0]);
    expect(simplifyIndices(pts, 0.5)).toEqual([0, 49]);
  });

  it('drops small noise but keeps real corners', () => {
    const pts = [
      [0, 0, 0],
      [10, 0.2, 0],
      [20, -0.2, 0],
      [30, 0, 0], // corner
      [30, 10, 0.1],
      [30, 20, 0],
    ];
    expect(simplifyIndices(pts, 0.5)).toEqual([0, 3, 5]);
  });

  it('respects extra dimensions (e.g. scaled vario)', () => {
    const pts = [
      [0, 0, 0, 0],
      [10, 0, 0, 5], // geometric straight line, but a color change
      [20, 0, 0, 0],
    ];
    expect(simplifyIndices(pts, 0.5)).toEqual([0, 1, 2]);
  });

  it('approximates a circle within tolerance', () => {
    const r = 55;
    const pts = Array.from({ length: 73 }, (_, i) => {
      const a = (i * 5 * Math.PI) / 180;
      return [r * Math.cos(a), r * Math.sin(a), 0];
    });
    const idx = simplifyIndices(pts, 0.5);
    expect(idx.length).toBeGreaterThan(12);
    expect(idx.length).toBeLessThan(73);
  });

  it('always keeps the requested indices (e.g. the launch fix)', () => {
    const pts = Array.from({ length: 50 }, (_, i) => [i * 10, 0, 0]);
    expect(simplifyIndices(pts, 0.5, [17])).toEqual([0, 17, 49]);
  });

  it('handles 0, 1 and 2 points', () => {
    expect(simplifyIndices([], 1)).toEqual([]);
    expect(simplifyIndices([[0, 0, 0]], 1)).toEqual([0]);
    expect(simplifyIndices([[0, 0, 0], [1, 1, 1]], 1)).toEqual([0, 1]);
  });
});

describe('smoothPoints', () => {
  it('averages within a centred time window and keeps the endpoints', () => {
    const times = [0, 1000, 2000, 3000, 4000];
    const pts = [[0], [10], [0], [10], [0]];
    const out = smoothPoints(pts, times, 1000);
    expect(out[0]).toEqual([0]);
    expect(out[4]).toEqual([0]);
    expect(out[1]![0]).toBeCloseTo(10 / 3, 6);
    expect(out[2]![0]).toBeCloseTo(20 / 3, 6);
  });

  it('keeps pinned points raw (e.g. the takeoff on the ground)', () => {
    const times = [0, 1000, 2000, 3000, 4000];
    const pts = [[0], [10], [0], [10], [0]];
    const out = smoothPoints(pts, times, 1000, (i) => i <= 1);
    expect(out[1]).toEqual([10]);
    expect(out[2]![0]).toBeCloseTo(20 / 3, 6);
  });

  it('leaves linear motion unchanged', () => {
    const times = [0, 1000, 2000, 3000, 4000, 5000];
    const pts = times.map((t) => [t / 100, 2 * (t / 100), 5]);
    const out = smoothPoints(pts, times, 2000);
    out.forEach((p, i) => p.forEach((v, d) => expect(v).toBeCloseTo(pts[i]![d]!, 9)));
  });
});
