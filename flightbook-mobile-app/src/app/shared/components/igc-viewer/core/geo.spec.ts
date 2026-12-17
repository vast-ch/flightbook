import { bearingDeg, distanceM, lerpAngleDeg, normalizeDeg } from './geo';

describe('geo helpers', () => {
  it('distanceM: one degree of latitude ≈ 111.2 km, zero for same point', () => {
    expect(distanceM(46, 8, 47, 8)).toBeCloseTo(111_195, -1);
    expect(distanceM(46.4, 8.1, 46.4, 8.1)).toBe(0);
  });

  it('distanceM: longitude degrees shrink with cos(latitude)', () => {
    expect(distanceM(46, 8, 46, 9)).toBeCloseTo(111_195 * Math.cos((46 * Math.PI) / 180), -2);
  });

  it('bearingDeg: cardinal directions', () => {
    expect(bearingDeg(46, 8, 46.1, 8)).toBeCloseTo(0, 6);
    expect(bearingDeg(46, 8, 46, 8.1)).toBeCloseTo(90, 1);
    expect(bearingDeg(46, 8, 45.9, 8)).toBeCloseTo(180, 6);
    expect(bearingDeg(46, 8, 46, 7.9)).toBeCloseTo(270, 1);
  });

  it('normalizeDeg wraps into [0, 360)', () => {
    expect(normalizeDeg(-10)).toBe(350);
    expect(normalizeDeg(370)).toBe(10);
    expect(normalizeDeg(720)).toBe(0);
  });

  it('lerpAngleDeg takes the short way around', () => {
    expect(lerpAngleDeg(350, 10, 0.5)).toBeCloseTo(0, 6);
    expect(lerpAngleDeg(10, 350, 0.25)).toBeCloseTo(5, 6);
    expect(lerpAngleDeg(90, 270, 0)).toBe(90);
  });
});
