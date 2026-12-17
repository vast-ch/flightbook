import {
  DATUM_FALLBACK_M,
  computeAltitudeProfile,
  datumOffset,
  datumOffsetInfo,
  detectLaunch,
  downsampleIndices,
  interpolateOnto,
  chooseAltitudeSeries,
  chooseDriftModel,
  clearanceLift,
  driftOffsets,
  fitScale,
  detectLanding,
  liftOffset,
  offsetsOverTime,
  postLandingIndices,
  preLaunchIndices,
  takeoffIndices,
} from './altitude';

describe('datumOffset', () => {
  it('uses the median of terrain - GPS over the first ~10 valid fixes', () => {
    const terrain = [2200, 2200, 2200, 2200, 2200, 2200, 2200, 2200, 2200, 2200, 2200, 2200];
    const gps = [2150, 2160, 2155, 2150, 2400, 2150, 2152, 2158, 2151, 2149, 1000, 1000];
    // diffs (first 10) sorted: -200 40 42 45 48 49 50 50 50 51 -> median 48.5
    expect(datumOffset(terrain, gps)).toBeCloseTo(48.5, 6);
  });

  it('skips fixes whose values are not finite', () => {
    const terrain = [Number.NaN, 1000, 1000, 1000];
    const gps = [900, 990, 991, 992];
    expect(datumOffset(terrain, gps)).toBeCloseTo(9, 6);
  });

  it('clamps to [-100, +150] m', () => {
    expect(datumOffset([1000], [500])).toBe(150);
    expect(datumOffset([1000], [1500])).toBe(-100);
  });

  it('falls back to 50 m when nothing valid is available', () => {
    expect(DATUM_FALLBACK_M).toBe(50);
    expect(datumOffset([], [])).toBe(50);
    expect(datumOffset([Number.NaN], [1000])).toBe(50);
  });
});

describe('datumOffsetInfo', () => {
  it('reports whether the offset had to be clamped', () => {
    expect(datumOffsetInfo([1000], [990])).toEqual({ offset: 10, clamped: false });
    expect(datumOffsetInfo([1000], [500])).toEqual({ offset: 150, clamped: true });
    expect(datumOffsetInfo([], [])).toEqual({ offset: 50, clamped: false });
  });
});

describe('downsampleIndices', () => {
  it('returns all indices when below the limit', () => {
    expect(downsampleIndices(5, 10)).toEqual([0, 1, 2, 3, 4]);
  });

  it('keeps first and last, stays within the limit and is sorted/unique', () => {
    const idx = downsampleIndices(10_000, 1500);
    expect(idx[0]).toBe(0);
    expect(idx[idx.length - 1]).toBe(9_999);
    expect(idx.length).toBeLessThanOrEqual(1500);
    expect(idx.length).toBeGreaterThan(1400);
    for (let i = 1; i < idx.length; i++) expect(idx[i]!).toBeGreaterThan(idx[i - 1]!);
  });
});

describe('interpolateOnto', () => {
  it('linearly interpolates sampled values onto all fixes by time', () => {
    const times = [0, 1000, 2000, 3000, 4000];
    const out = interpolateOnto([0, 4], [100, 500], times);
    expect(out).toEqual([100, 200, 300, 400, 500]);
  });

  it('uses time, not index, for uneven intervals', () => {
    const times = [0, 1000, 4000];
    expect(interpolateOnto([0, 2], [0, 40], times)).toEqual([0, 10, 40]);
  });

  it('bridges non-finite samples', () => {
    const times = [0, 1, 2, 3];
    expect(interpolateOnto([0, 1, 2, 3], [0, Number.NaN, Number.NaN, 30], times)).toEqual([
      0, 10, 20, 30,
    ]);
  });
});

describe('takeoffIndices', () => {
  it('returns the first N valid fixes', () => {
    const valid = [false, false, true, true, false, true, true, true];
    expect(takeoffIndices(valid, 4)).toEqual([2, 3, 5, 6]);
  });

  it('falls back to the first N fixes when none is valid', () => {
    expect(takeoffIndices([false, false, false], 2)).toEqual([0, 1]);
  });
});

describe('detectLaunch', () => {
  const times = Array.from({ length: 120 }, (_, i) => i * 1000);

  it('finds the first fix of sustained movement (> 4 m/s for 10 s)', () => {
    const speed = times.map((_, i) => (i < 40 ? 1 : 9));
    expect(detectLaunch(times, speed)).toBe(40);
  });

  it('ignores short bursts (walking to launch, a gust while ground handling)', () => {
    const speed = times.map((_, i) => (i >= 10 && i < 15 ? 6 : i >= 60 ? 10 : 0.5));
    expect(detectLaunch(times, speed)).toBe(60);
  });

  it('returns 0 when the recording starts in the air', () => {
    expect(detectLaunch(times, times.map(() => 10))).toBe(0);
  });

  it('returns null without sustained movement', () => {
    expect(detectLaunch(times, times.map(() => 2))).toBeNull();
  });
});

describe('preLaunchIndices', () => {
  const times = Array.from({ length: 100 }, (_, i) => i * 1000);

  it('takes the last on-ground fixes before launch plus the launch fix', () => {
    expect(preLaunchIndices(times, 50)).toEqual([40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50]);
  });

  it('only uses fixes from the last 30 s before launch', () => {
    const sparse = [0, 100_000, 125_000, 130_000];
    expect(preLaunchIndices(sparse, 3)).toEqual([2, 3]);
  });

  it('is just the launch fix for an airborne start', () => {
    expect(preLaunchIndices(times, 0)).toEqual([0]);
  });
});

describe('detectLanding', () => {
  const times = Array.from({ length: 100 }, (_, i) => i * 1000);
  const flat = times.map(() => 600);

  it('finds the first fix of the slow, level stretch that ends the recording', () => {
    const speed = times.map((_, i) => (i < 80 ? 9 : 0.8));
    expect(detectLanding(times, speed, flat)).toBe(80);
  });

  it('puts the touchdown where the altitude has settled, not on the slow final flare', () => {
    const speed = times.map((_, i) => (i < 80 ? 9 : 2));
    const alt = times.map((_, i) => (i < 86 ? 700 - (i - 80) * 2 : 689));
    // slow from fix 80, but still sinking 2 m/s until fix 86
    expect(detectLanding(times, speed, alt)).toBe(85);
  });

  it('returns null when the recording ends in flight', () => {
    expect(detectLanding(times, times.map(() => 9), flat)).toBeNull();
  });

  it('returns null for a short slow tail', () => {
    const speed = times.map((_, i) => (i < 95 ? 9 : 0.5));
    expect(detectLanding(times, speed, flat)).toBeNull();
  });

  it('ignores slow flight that still changes altitude (soaring into a headwind)', () => {
    const speed = times.map((_, i) => (i < 60 ? 9 : 2));
    const alt = times.map((_, i) => 1500 + Math.max(0, i - 60) * 2);
    expect(detectLanding(times, speed, alt)).toBeNull();
  });
});

describe('postLandingIndices', () => {
  const times = Array.from({ length: 100 }, (_, i) => i * 5000);

  it('takes the landing fix and the on-ground fixes in the next 30 s', () => {
    expect(postLandingIndices(times, 90)).toEqual([90, 91, 92, 93, 94, 95]);
    expect(postLandingIndices(times, 98)).toEqual([98, 99]);
  });
});

describe('offsetsOverTime', () => {
  const times = [0, 1000, 2000, 3000, 4000, 5000];

  it('is constant without a landing', () => {
    expect(offsetsOverTime(times, 1, 10, null, null)).toEqual([10, 10, 10, 10, 10, 10]);
  });

  it('interpolates linearly from launch to landing and holds outside', () => {
    expect(offsetsOverTime(times, 1, 10, 4, -20)).toEqual([10, 10, 0, -10, -20, -20]);
  });
});

describe('chooseAltitudeSeries', () => {
  it('keeps GPS when the series agree within 100 m', () => {
    expect(chooseAltitudeSeries({ disagreement: 60, gpsDrift: 80, baroDrift: 5 })).toBe('gps');
  });

  it('picks the series with clearly less drift when they disagree', () => {
    expect(chooseAltitudeSeries({ disagreement: 210, gpsDrift: 90, baroDrift: 20 })).toBe('baro');
    expect(chooseAltitudeSeries({ disagreement: 210, gpsDrift: 20, baroDrift: 90 })).toBe('gps');
  });

  it('prefers GPS when the drifts are about equal', () => {
    expect(chooseAltitudeSeries({ disagreement: 210, gpsDrift: 87, baroDrift: 84 })).toBe('gps');
  });

  it('keeps GPS when a drift is unknown', () => {
    expect(chooseAltitudeSeries({ disagreement: 210, gpsDrift: null, baroDrift: 10 })).toBe('gps');
  });
});

describe('fitScale', () => {
  it('takes k from the launch and landing anchors', () => {
    // 1945 indicated on a 1908 m launch, 689 indicated in a 565 m field
    const r = fitScale(1945, 1908, 689, 565);
    expect(r.k).toBeCloseTo(1343 / 1256, 9);
    expect(r.clamped).toBe(false);
  });

  it('clamps k to [0.9, 1.15]', () => {
    expect(fitScale(2000, 2000, 1000, 700)).toEqual({ k: 1.15, clamped: true });
    expect(fitScale(2000, 2000, 1000, 1200)).toEqual({ k: 0.9, clamped: true });
  });
});

describe('chooseDriftModel', () => {
  it('scales with altitude when launch and landing are at least 300 m apart', () => {
    expect(chooseDriftModel(1945, 689)).toBe('scale');
  });
  it('blends in time when they are at a similar altitude', () => {
    expect(chooseDriftModel(1945, 1800)).toBe('time');
  });
  it('is constant without a landing', () => {
    expect(chooseDriftModel(1945, null)).toBe('constant');
  });
});

describe('driftOffsets', () => {
  const times = [0, 1000, 2000, 3000, 4000];
  const alt = [1945, 2945, 3439, 1945, 689];

  it('scale: corrected = launchTrue + (alt − launchAlt)·k, landing pinned', () => {
    const k = 1343 / 1256;
    const off = driftOffsets({ times, alt, launch: 0, launchOffset: -37, landing: 4, landingOffset: -124, model: 'scale', k });
    const corrected = alt.map((a, i) => a + off[i]!);
    expect(corrected[0]).toBeCloseTo(1908, 6);
    expect(corrected[2]).toBeCloseTo(1908 + (3439 - 1945) * k, 6);
    expect(corrected[4]).toBeCloseTo(565, 6);
  });

  it('scale with a clamped k: the residual is blended in time so the landing stays pinned', () => {
    const off = driftOffsets({ times, alt, launch: 0, launchOffset: -37, landing: 4, landingOffset: -124, model: 'scale', k: 1.0 });
    expect(alt[0]! + off[0]!).toBeCloseTo(1908, 6);
    expect(alt[4]! + off[4]!).toBeCloseTo(565, 6);
    expect(off[2]).toBeCloseTo(-37 + (-124 + 37) * 0.5, 6);
  });

  it('time and constant models', () => {
    expect(driftOffsets({ times, alt, launch: 0, launchOffset: 10, landing: 4, landingOffset: -10, model: 'time', k: null })).toEqual([10, 5, 0, -5, -10]);
    expect(driftOffsets({ times, alt, launch: 0, launchOffset: 10, landing: null, landingOffset: null, model: 'constant', k: null })).toEqual([10, 10, 10, 10, 10]);
  });
});

describe('clearanceLift', () => {
  const n = 400;
  const times = Array.from({ length: n }, (_, i) => i * 1000);
  const flat = times.map(() => 1000);

  it('lifts a ridge crossing smoothly and leaves the pinned ends alone', () => {
    const rendered = times.map(() => 1100);
    // ridge at fix 200: 20 m above the track for 5 s
    const terrain = times.map((_, i) => (i >= 198 && i <= 202 ? 1120 : 1000));
    const lift = clearanceLift(times, rendered, terrain, 10, 390);
    for (let i = 198; i <= 202; i++) expect(rendered[i]! + lift[i]!).toBeGreaterThanOrEqual(1123 - 1e-9);
    // gentle: no jump between neighbouring fixes, already rising 30 s ahead
    for (let i = 1; i < n; i++) expect(Math.abs(lift[i]! - lift[i - 1]!)).toBeLessThan(2);
    expect(lift[170]).toBeGreaterThan(0);
    expect(lift[100]).toBe(0);
    expect(lift[10]).toBe(0);
    expect(lift[390]).toBe(0);
  });

  it('needs no margin right at launch and landing, so the ends stay on the ground', () => {
    const rendered = times.map(() => 1000); // rolling along the ground the whole time
    const lift = clearanceLift(times, rendered, flat, 0, n - 1);
    expect(lift[0]).toBe(0);
    expect(lift[n - 1]).toBe(0);
    expect(lift[200]).toBeGreaterThan(2.9); // 3 m clearance in mid-flight
  });

  it('never lifts before launch or after landing, and ignores missing terrain', () => {
    const rendered = times.map(() => 900);
    const terrain = times.map((_, i) => (i === 300 ? Number.NaN : 1000));
    const lift = clearanceLift(times, rendered, terrain, 100, 350);
    expect(lift.slice(0, 101).every((v) => v === 0)).toBe(true);
    expect(lift.slice(350).every((v) => v === 0)).toBe(true);
    expect(lift[200]).toBeGreaterThanOrEqual(103 - 1e-9);
  });
});

describe('liftOffset', () => {
  it('leaves the offset alone when nothing is below the terrain', () => {
    expect(liftOffset(10, [100, 120], [95, 130], 1)).toEqual({ offset: 10, lift: 0 });
  });

  it('raises by the largest deficit plus the margin, with no upper clamp', () => {
    // rendered = gps + 150 -> 2150 vs terrain 2400: 250 m deficit
    expect(liftOffset(150, [2400, 2300], [2000, 2000], 0)).toEqual({ offset: 400, lift: 250 });
    expect(liftOffset(0, [100, 105], [98, 100], 1)).toEqual({ offset: 6, lift: 6 });
  });

  it('ignores missing terrain samples', () => {
    expect(liftOffset(0, [Number.NaN, 100], [50, 100], 1)).toEqual({ offset: 0, lift: 0 });
  });
});

describe('computeAltitudeProfile', () => {
  const n = 600;
  const times = Array.from({ length: n }, (_, i) => i * 1000);
  // the fix index is encoded in the latitude so fake samplers can vary by fix
  const positions = times.map((_, i) => ({ lat: 46.4 + i * 1e-5, lon: 8.1 }));
  const idxOf = (p: { lat: number }) => Math.round((p.lat - 46.4) / 1e-5);
  const valid = times.map(() => true);
  const groundStartSpeed = times.map((_, i) => (i < 30 ? 0.5 : 9)); // launch at fix 30

  it('uses coarse sampling for the profile and precise sampling around takeoff', async () => {
    let profileCount = 0;
    const precise: number[] = [];
    // standing at 2160 m GPS for 30 fixes, then climbing; terrain 2200 m
    const gpsAlt = times.map((_, i) => 2160 + Math.max(0, i - 30) * 0.5);
    const profile = await computeAltitudeProfile(
      { times, positions, gpsAlt, valid, speed: groundStartSpeed },
      {
        profile: async (pts) => {
          profileCount = pts.length;
          return pts.map(() => 2190); // coarse level: 10 m too low
        },
        precise: async (pts) => {
          precise.push(...pts.map(idxOf));
          return pts.map(() => 2200);
        },
      },
    );
    expect(profileCount).toBeLessThanOrEqual(1500);
    expect(precise).toContain(30); // launch fix
    expect(precise).toContain(20); // on-ground fix before launch
    expect(precise).toContain(0); // the whole time on launch is sampled precisely too
    // plus clearance samples about every 2 s where the track is low over the terrain
    expect(precise.length).toBeLessThanOrEqual(31 + 11 + 600 / 2);
    expect(profile.preciseSamples).toBe(precise.length);
    expect(profile.launchIndex).toBe(30);
    expect(profile.offset).toBeCloseTo(40, 6);
    expect(profile.lift).toBe(0);
    expect(profile.offsetClamped).toBe(false);
    expect(profile.renderHeight[30]).toBeCloseTo(2200, 6);
    expect(profile.terrain[30]).toBeCloseTo(2200, 6);
    expect(profile.terrain[5]).toBeCloseTo(2200, 6); // not the coarse 2190
    expect(profile.ground[300]).toBeCloseTo(2190 - 40, 6);
  });

  it('derives the offset from the fixes just before launch, not the first fixes', async () => {
    // logger switched on in the cable car: the first minutes are 300 m off
    const speed = times.map((_, i) => (i < 200 ? 0.5 : 9));
    const gpsAlt = times.map((_, i) => (i < 150 ? 1900 : 2195));
    const profile = await computeAltitudeProfile(
      { times, positions, gpsAlt, valid, speed },
      { profile: async (pts) => pts.map(() => 2200), precise: async (pts) => pts.map(() => 2200) },
    );
    expect(profile.launchIndex).toBe(200);
    expect(profile.offset).toBeCloseTo(5, 6);
  });

  it('lifts the whole track beyond the +150 m clamp if the takeoff would be underground', async () => {
    const gpsAlt = times.map(() => 2000);
    const profile = await computeAltitudeProfile(
      { times, positions, gpsAlt, valid, speed: groundStartSpeed },
      { profile: async (pts) => pts.map(() => 2300), precise: async (pts) => pts.map(() => 2300) },
    );
    expect(profile.offsetClamped).toBe(true);
    expect(profile.offset).toBeCloseTo(300, 6);
    expect(profile.lift).toBeCloseTo(150, 6);
    expect(profile.renderHeight[30]).toBeCloseTo(2300, 6);
  });

  it('puts an airborne start on the ground only if it would be underground', async () => {
    const speed = times.map(() => 10);
    // flying away from a slope: terrain drops 2 m/s, glider sinks 0.5 m/s
    const terrainAt = (i: number) => 2000 - 2 * i;
    const gpsAlt = times.map((_, i) => 1990 - 0.5 * i);
    const profile = await computeAltitudeProfile(
      { times, positions, gpsAlt, valid, speed },
      {
        profile: async (pts) => pts.map((p) => terrainAt(idxOf(p))),
        precise: async (pts) => pts.map((p) => terrainAt(idxOf(p))),
      },
    );
    expect(profile.launchIndex).toBe(0);
    expect(profile.offset).toBeCloseTo(10, 6); // GPS trusted (0), then lifted 10 m
    expect(profile.renderHeight[0]).toBeCloseTo(2000, 6);
  });

  it('pins an airborne start that is above the terrain down onto it', async () => {
    const speed = times.map(() => 10);
    const gpsAlt = times.map(() => 2060);
    const profile = await computeAltitudeProfile(
      { times, positions, gpsAlt, valid, speed },
      { profile: async (pts) => pts.map(() => 2000), precise: async (pts) => pts.map(() => 2000) },
    );
    expect(profile.launchIndex).toBe(0);
    expect(profile.offset).toBeCloseTo(-60, 6);
    expect(profile.renderHeight[0]).toBeCloseTo(2000, 6);
    expect(profile.landingIndex).toBeNull();
    expect(profile.offsets.every((o, i) => o - profile.clearance[i]! === profile.offset)).toBe(true);
  });

  it('pins an airborne start far below the terrain without the clamp', async () => {
    const speed = times.map(() => 10);
    const gpsAlt = times.map(() => 1735);
    const profile = await computeAltitudeProfile(
      { times, positions, gpsAlt, valid, speed },
      { profile: async (pts) => pts.map(() => 1500), precise: async (pts) => pts.map(() => 1908) },
    );
    expect(profile.offset).toBeCloseTo(173, 6);
    expect(profile.offsetClamped).toBe(false);
  });

  describe('with a landing', () => {
    // airborne start at fix 0, flight until fix 500, then 100 s standing in the landing field
    const speed = times.map((_, i) => (i < 500 ? 10 : 0.5));
    const terrainAt = (i: number) => (i < 500 ? 1900 - i * 2 : 900);
    const samplers = {
      profile: async (pts: { lat: number }[]) => pts.map((p) => terrainAt(idxOf(p))),
      precise: async (pts: { lat: number }[]) => pts.map((p) => terrainAt(idxOf(p))),
    };

    it('scales a baro-like error with height when launch and landing are far apart', async () => {
      // indicated heights 7 % too small relative to launch (hot day): 1937 → 1007 over a 1000 m drop
      const gpsAlt = times.map((_, i) => (i < 500 ? 1937 - (i * 2) / 1.07 : 1937 - 1000 / 1.07));
      const profile = await computeAltitudeProfile({ times, positions, gpsAlt, valid, speed }, samplers);
      expect(profile.model).toBe('scale');
      expect(profile.scale).toBeCloseTo(1.07, 6);
      for (const i of [0, 100, 250, 499, 550]) {
        // on the terrain before the in-flight clearance lift (the track follows it exactly here)
        expect(profile.renderHeight[i]! - profile.clearance[i]! - profile.terrain[i]!).toBeCloseTo(0, 6);
      }
      expect(profile.series).toBe('gps');
    });

    it('blends the offset in time when launch and landing are at a similar altitude', async () => {
      const flatTerrain = { profile: async (p: unknown[]) => p.map(() => 900), precise: async (p: unknown[]) => p.map(() => 900) };
      const gpsAlt = times.map((_, i) => (i < 500 ? 940 + Math.abs(Math.sin(i / 40)) * 300 - (i * 87) / 500 : 853));
      const profile = await computeAltitudeProfile({ times, positions, gpsAlt, valid, speed }, flatTerrain);
      expect(profile.model).toBe('time');
      expect(profile.landingIndex).toBe(500);
      expect(profile.offset).toBeCloseTo(-40, 6);
      expect(profile.landingOffset).toBeCloseTo(47, 6);
      // the chart ground uses the same time-varying offset: AGL = alt − ground
      expect(gpsAlt[550]! - profile.ground[550]!).toBeCloseTo(0, 6);
    });

    it('lifts a ridge in mid-flight smoothly, with launch and landing on the ground', async () => {
      const gpsAlt = times.map((_, i) => (i < 500 ? 1950 - i * 2 : 950));
      const ridge = (i: number) => terrainAt(i) + (i >= 248 && i <= 252 ? 70 : 0); // track 20 m inside it
      const profile = await computeAltitudeProfile(
        { times, positions, gpsAlt, valid, speed },
        { profile: async (pts) => pts.map((p) => ridge(idxOf(p))), precise: async (pts) => pts.map((p) => ridge(idxOf(p))) },
      );
      for (let i = 248; i <= 252; i++) expect(profile.renderHeight[i]! - profile.terrain[i]!).toBeGreaterThanOrEqual(3 - 1e-6);
      expect(profile.renderHeight[0]! - profile.terrain[0]!).toBeCloseTo(0, 6);
      expect(profile.renderHeight[500]! - profile.terrain[500]!).toBeCloseTo(0, 6);
      expect(profile.maxClearanceLift).toBeGreaterThan(20);
      for (let i = 1; i < 500; i++) expect(Math.abs(profile.offsets[i]! - profile.offsets[i - 1]!)).toBeLessThan(3);
    });

    it('keeps the last minute before landing above the terrain', async () => {
      // 30 s before landing the track sinks 4 m into a hill under the final glide
      const gpsAlt = times.map((_, i) => (i < 500 ? 1950 - i * 2 : 950));
      const hill = (i: number) => (i === 470 ? terrainAt(i) + 54 : terrainAt(i));
      const profile = await computeAltitudeProfile(
        { times, positions, gpsAlt, valid, speed },
        {
          profile: async (pts) => pts.map((p) => hill(idxOf(p))),
          precise: async (pts) => pts.map((p) => hill(idxOf(p))),
        },
      );
      for (const i of [470, 480, 499]) {
        expect(profile.renderHeight[i]! - profile.terrain[i]!).toBeGreaterThanOrEqual(0);
      }
    });

    it('uses the pressure altitude when it drifts clearly less than GPS', async () => {
      const gpsAlt = times.map((_, i) => (i < 500 ? 1937 - i * 1.5 : 1150)); // drifts 250 m
      const baroAlt = times.map((_, i) => (i < 500 ? 1735 - i * 2 : 735)); // constant 165 m low
      const profile = await computeAltitudeProfile(
        { times, positions, gpsAlt, baroAlt, valid, speed },
        samplers,
      );
      expect(profile.series).toBe('baro');
      expect(profile.offset).toBeCloseTo(165, 6);
      expect(profile.landingOffset).toBeCloseTo(165, 6);
      expect(profile.renderHeight[300]! - profile.clearance[300]!).toBeCloseTo(baroAlt[300]! + 165, 6);
    });
  });

  it('lifts a fix in the first minute after launch that is underground, keeping the launch pinned', async () => {
    // on the ground at 2200 until launch; 20 s after launch a ridge 5 m above the track
    const gpsAlt = times.map((_, i) => (i <= 30 ? 2200 : 2200 - (i - 30) * 0.2));
    const terrainAt = (i: number) => (i === 50 ? 2201 : 2200 - Math.max(0, i - 30) * 3);
    const profile = await computeAltitudeProfile(
      { times, positions, gpsAlt, valid, speed: groundStartSpeed },
      {
        profile: async (pts) => pts.map((p) => terrainAt(idxOf(p))),
        precise: async (pts) => pts.map((p) => terrainAt(idxOf(p))),
      },
    );
    expect(profile.offset).toBeCloseTo(0, 6);
    expect(profile.renderHeight[30]).toBeCloseTo(2200, 6);
    expect(profile.renderHeight[50]).toBeGreaterThan(2201);
    expect(profile.liftedFixes).toBeGreaterThan(0);
    // chart ground and AGL follow what is drawn
    expect(profile.renderHeight[50]! - profile.terrain[50]!).toBeCloseTo(gpsAlt[50]! - profile.ground[50]!, 6);
  });

  it('falls back to the first valid fixes without a detectable launch', async () => {
    const gpsAlt = times.map(() => 2160);
    const profile = await computeAltitudeProfile(
      { times, positions, gpsAlt, valid, speed: times.map(() => 1) },
      { profile: async (pts) => pts.map(() => 2200), precise: async (pts) => pts.map(() => 2200) },
    );
    expect(profile.launchIndex).toBeNull();
    expect(profile.offset).toBeCloseTo(40, 6);
  });

  it('falls back to the profile samples when precise sampling fails', async () => {
    const gpsAlt = times.map(() => 2160);
    const profile = await computeAltitudeProfile(
      { times, positions, gpsAlt, valid, speed: groundStartSpeed },
      {
        profile: async (pts) => pts.map(() => 2190),
        precise: async () => {
          throw new Error('nope');
        },
      },
    );
    expect(profile.offset).toBeCloseTo(30, 6);
  });

  it('uses the fallback offset when terrain sampling fails entirely', async () => {
    const fail = async (): Promise<number[]> => {
      throw new Error('offline');
    };
    const profile = await computeAltitudeProfile(
      {
        times: [0, 1],
        positions: [
          { lat: 0, lon: 0 },
          { lat: 0, lon: 0 },
        ],
        gpsAlt: [100, 110],
        valid: [true, true],
        speed: [0, 0],
      },
      { profile: fail, precise: fail },
    );
    expect(profile.offset).toBe(50);
    expect(profile.renderHeight).toEqual([150, 160]);
    expect(profile.ground.every((g) => Number.isNaN(g))).toBe(true);
  });
});
