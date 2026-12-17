import { buildFlight, parseFlight, sampleFlight, indexAtTime, type RawFix } from './flight';

import { CLIMB_IGC } from './climb.fixture';

const fixture = CLIMB_IGC;

function synthetic(n: number, dtSec: number, climb: number, speedMs = 10): RawFix[] {
  const fixes: RawFix[] = [];
  const t0 = Date.UTC(2026, 6, 15, 10, 0, 0);
  for (let i = 0; i < n; i++) {
    const t = i * dtSec;
    fixes.push({
      time: t0 + t * 1000,
      lat: 46.4 + (speedMs * t) / 111_195, // northbound
      lon: 8.1,
      gpsAlt: 2000 + climb * t,
      pressureAlt: 1950 + climb * t,
      valid: true,
    });
  }
  return fixes;
}

describe('parseFlight', () => {
  const flight = parseFlight(fixture);

  it('parses all B records with times, positions and metadata', () => {
    expect(flight.fixes).toHaveLength(21);
    expect(flight.fixes[0]!.time).toBe(Date.UTC(2026, 6, 15, 10, 0, 0));
    expect(flight.fixes[20]!.time - flight.fixes[0]!.time).toBe(20_000);
    expect(flight.fixes[0]!.lat).toBeCloseTo(46.4, 6);
    expect(flight.fixes[0]!.lon).toBeCloseTo(8.11, 6);
    expect(flight.pilot).toBe('Test Pilot');
    expect(flight.glider).toBe('Test Wing');
    expect(flight.startTime).toBe(flight.fixes[0]!.time);
    expect(flight.endTime).toBe(flight.fixes[20]!.time);
  });

  it('fills a missing GPS altitude at the edge with baro + median(GPS - baro), not raw baro', () => {
    const f = flight.fixes[20]!;
    // GPS runs 50 m above baro all flight; the true GPS value would be 2040
    expect(f.gpsAlt).toBeCloseTo(2040, 6);
    expect(f.pressureAlt).toBe(1990);
  });

  it('interpolates an isolated missing pressure altitude between its neighbours', () => {
    const f = flight.fixes[19]!;
    expect(f.gpsAlt).toBe(2038);
    expect(f.pressureAlt).toBeCloseTo(1988, 6);
  });

  it('keeps the climb rate steady next to altitude gaps', () => {
    for (const f of flight.fixes.slice(15)) expect(f.vario).toBeCloseTo(2, 1);
  });

  it('derives the climb rate, speed and heading', () => {
    const mid = flight.fixes[10]!;
    expect(mid.vario).toBeCloseTo(2, 1);
    // 0.01 arc-minute per second northbound ≈ 18.5 m/s
    expect(mid.speed).toBeCloseTo(18.53, 0);
    expect(mid.heading).toBeCloseTo(0, 0);
  });

  it('accepts a file without an A record (lenient)', () => {
    const noA = fixture.split('\n').slice(1).join('\n');
    expect(parseFlight(noA).fixes).toHaveLength(21);
  });

  it('handles a midnight UTC rollover with increasing timestamps', () => {
    const igc = [
      'AXXX001',
      'HFDTEDATE:150726,01',
      'B2359584624000N00806600EA0195002000',
      'B2359594624010N00806600EA0195102001',
      'B0000004624020N00806600EA0195202002',
      'B0000014624030N00806600EA0195302003',
    ].join('\r\n');
    const f = parseFlight(igc);
    expect(f.fixes).toHaveLength(4);
    expect(f.fixes[2]!.time - f.fixes[1]!.time).toBe(1000);
    expect(f.fixes[3]!.time).toBe(Date.UTC(2026, 6, 16, 0, 0, 1));
  });

  it('rejects files with fewer than 2 fixes', () => {
    const igc = ['AXXX001', 'HFDTEDATE:150726,01', 'B1000004624000N00806600EA0195002000'].join('\n');
    expect(() => parseFlight(igc)).toThrow(/at least 2/);
  });

  it('throws a readable error for garbage input', () => {
    expect(() => parseFlight('hello world')).toThrow(/IGC/);
  });
});

describe('buildFlight', () => {
  it('computes a constant vario for a constant climb at 1 s logging', () => {
    const flight = buildFlight(synthetic(60, 1, 2.5));
    for (const f of flight.fixes) expect(f.vario).toBeCloseTo(2.5, 6);
  });

  it('computes a constant vario for a constant sink at 5 s logging', () => {
    const flight = buildFlight(synthetic(30, 5, -1.5));
    for (const f of flight.fixes) expect(f.vario).toBeCloseTo(-1.5, 6);
  });

  it('smooths noisy altitude over about 5 seconds', () => {
    // GPS only (no baro), so the smoothing itself is exercised
    const fixes = synthetic(60, 1, 0).map((f) => ({ ...f, pressureAlt: null }));
    fixes.forEach((f, i) => (f.gpsAlt = f.gpsAlt! + (i % 2 === 0 ? 1 : -1)));
    const flight = buildFlight(fixes);
    const max = Math.max(...flight.fixes.slice(5, -5).map((f) => Math.abs(f.vario)));
    expect(max).toBeLessThan(0.6);
  });

  it('computes ground speed and heading for an eastbound track', () => {
    const fixes = synthetic(20, 1, 0, 0).map((f, i) => ({
      ...f,
      lon: 8.1 + (12 * i) / (111_195 * Math.cos((46.4 * Math.PI) / 180)),
    }));
    const flight = buildFlight(fixes);
    expect(flight.fixes[10]!.speed).toBeCloseTo(12, 0);
    expect(flight.fixes[10]!.heading).toBeCloseTo(90, 0);
  });

  it('gives stationary leading fixes the first moving heading', () => {
    const still = synthetic(10, 1, 0, 0);
    const moving = synthetic(10, 1, 0, 0).map((f, i) => ({
      ...f,
      time: f.time + 10_000,
      lon: 8.1 + (10 * (i + 1)) / (111_195 * Math.cos((46.4 * Math.PI) / 180)),
    }));
    const flight = buildFlight([...still, ...moving]);
    expect(flight.fixes[0]!.heading).toBeCloseTo(90, 0);
    expect(flight.fixes[3]!.heading).toBeCloseTo(90, 0);
  });

  it('uses pressure altitude for the vario when a baro series exists', () => {
    const fixes = synthetic(60, 1, 1.5);
    fixes.forEach((f, i) => (f.gpsAlt = f.gpsAlt! + (i % 3) * 4)); // noisy GPS
    const flight = buildFlight(fixes);
    for (const f of flight.fixes) expect(f.vario).toBeCloseTo(1.5, 6);
  });

  it('falls back to GPS altitude for the vario without any baro data', () => {
    const fixes = synthetic(30, 1, -2).map((f) => ({ ...f, pressureAlt: null }));
    const flight = buildFlight(fixes);
    for (const f of flight.fixes) expect(f.vario).toBeCloseTo(-2, 6);
    expect(flight.fixes[5]!.pressureAlt).toBe(flight.fixes[5]!.gpsAlt);
  });

  it('uses the other series wholesale when one is missing for the whole file', () => {
    const fixes = synthetic(10, 1, 1).map((f) => ({ ...f, gpsAlt: null }));
    const flight = buildFlight(fixes);
    flight.fixes.forEach((f, i) => expect(f.gpsAlt).toBeCloseTo(1950 + i, 6));
  });

  it('interpolates an isolated GPS gap in the middle of the flight', () => {
    const fixes = synthetic(20, 1, 2);
    fixes[10]!.gpsAlt = null;
    const flight = buildFlight(fixes);
    expect(flight.fixes[10]!.gpsAlt).toBeCloseTo(2020, 6);
  });

  it('computes headings across north (350° → 10°) without averaging to 180°', () => {
    // north-north-westbound then north-north-eastbound
    const fixes = synthetic(20, 1, 0, 0).map((f, i) => {
      const east = i < 10 ? -0.17 * i : -1.7 + 0.17 * (i - 10);
      return { ...f, lat: 46.4 + (i * 1) / 111_195, lon: 8.1 + (east * 6) / 76_600 };
    });
    const flight = buildFlight(fixes);
    for (const f of flight.fixes) {
      const offNorth = Math.min(f.heading, 360 - f.heading);
      expect(offNorth).toBeLessThan(60);
    }
  });

  it('drops invalid duplicate/backwards timestamps', () => {
    const fixes = synthetic(5, 1, 1);
    fixes.splice(2, 0, { ...fixes[1]! });
    expect(buildFlight(fixes).fixes).toHaveLength(5);
  });
});

describe('indexAtTime / sampleFlight', () => {
  const flight = buildFlight(synthetic(11, 1, 2));

  it('finds the fix at or before a time and clamps', () => {
    expect(indexAtTime(flight, flight.startTime - 5000)).toBe(0);
    expect(indexAtTime(flight, flight.startTime + 3500)).toBe(3);
    expect(indexAtTime(flight, flight.endTime + 5000)).toBe(10);
  });

  it('interpolates heading along the short arc across north', () => {
    const f = buildFlight(synthetic(3, 1, 0));
    f.fixes[0]!.heading = 350;
    f.fixes[1]!.heading = 10;
    expect(sampleFlight(f, f.startTime + 500).heading).toBeCloseTo(0, 6);
  });

  it('interpolates values between fixes', () => {
    const s = sampleFlight(flight, flight.startTime + 2500);
    expect(s.gpsAlt).toBeCloseTo(2005, 6);
    expect(s.pressureAlt).toBeCloseTo(1955, 6);
    expect(s.vario).toBeCloseTo(2, 6);
  });
});
