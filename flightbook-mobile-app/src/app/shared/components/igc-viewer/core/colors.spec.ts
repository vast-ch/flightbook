import { VARIO_STOPS, varioToCss, varioToRgba } from './colors';

const close = (a: number[], b: number[]) =>
  a.forEach((v, i) => expect(v).toBeCloseTo(b[i]!, 5));

describe('varioToRgba', () => {
  it('returns the exact stop colors at the stop values', () => {
    for (const stop of VARIO_STOPS) {
      close(varioToRgba(stop.vario), [...stop.rgb, 1]);
    }
  });

  it('is red for strong sink and saturated green for strong lift', () => {
    const [r, g] = varioToRgba(-3);
    expect(r).toBeGreaterThan(0.8);
    expect(g).toBeLessThan(0.2);
    const [r2, g2, b2] = varioToRgba(4);
    expect(g2).toBeGreaterThan(0.7);
    expect(r2).toBeLessThan(0.1);
    expect(b2).toBeLessThan(0.2);
  });

  it('is near white/light grey at zero', () => {
    const [r, g, b] = varioToRgba(0);
    expect(Math.min(r, g, b)).toBeGreaterThan(0.85);
  });

  it('clamps outside the stop range', () => {
    close(varioToRgba(-10), varioToRgba(-3));
    close(varioToRgba(12), varioToRgba(4));
  });

  it('interpolates linearly between stops', () => {
    const a = varioToRgba(1);
    const b = varioToRgba(4);
    const mid = varioToRgba(2.5);
    close(mid, a.map((v, i) => (v + b[i]!) / 2));
  });

  it('treats NaN as neutral', () => {
    close(varioToRgba(Number.NaN), varioToRgba(0));
  });
});

describe('varioToCss', () => {
  it('produces an rgb() string', () => {
    expect(varioToCss(0)).toMatch(/^rgb\(\d+, \d+, \d+\)$/);
  });
});
