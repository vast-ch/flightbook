import { trackIntersectsSwitzerland } from './swiss-bounds';

describe('trackIntersectsSwitzerland', () => {
  it('accepts a flight inside Switzerland', () => {
    expect(trackIntersectsSwitzerland([
      { latitude: 46.4, longitude: 8.1 },
      { latitude: 46.5, longitude: 8.2 },
    ])).toBe(true);
  });

  it('accepts a cross-border flight that starts outside', () => {
    expect(trackIntersectsSwitzerland([
      { latitude: 45.9, longitude: 6.8 }, // Chamonix
      { latitude: 46.1, longitude: 7.1 }, // Martigny
    ])).toBe(true);
  });

  it('rejects a flight elsewhere in the Alps', () => {
    expect(trackIntersectsSwitzerland([
      { latitude: 47.2, longitude: 11.4 }, // Innsbruck
      { latitude: 47.3, longitude: 11.6 },
    ])).toBe(false);
  });

  it('rejects an empty or unusable track', () => {
    expect(trackIntersectsSwitzerland([])).toBe(false);
    expect(trackIntersectsSwitzerland(null)).toBe(false);
    expect(trackIntersectsSwitzerland([{ latitude: NaN, longitude: NaN }])).toBe(false);
  });
});
