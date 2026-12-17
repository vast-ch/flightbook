import { chunkRanges, chunksInWindow } from './track-chunks';

const seconds = (n: number) => Array.from({ length: n }, (_, i) => i * 1000);

describe('chunkRanges', () => {
  it('splits into consecutive chunks that share their boundary vertex', () => {
    const r = chunkRanges(seconds(10), 3000);
    expect(r).toEqual([
      { start: 0, end: 3 },
      { start: 3, end: 6 },
      { start: 6, end: 9 },
    ]);
  });

  it('covers every vertex and merges a short tail into the last chunk', () => {
    const r = chunkRanges(seconds(11), 4000);
    expect(r[0]!.start).toBe(0);
    expect(r[r.length - 1]!.end).toBe(10);
    for (let i = 1; i < r.length; i++) expect(r[i]!.start).toBe(r[i - 1]!.end);
    for (const c of r) expect(c.end).toBeGreaterThan(c.start);
  });

  it('handles uneven intervals by time', () => {
    const times = [0, 1000, 6000, 7000, 8000, 20000];
    expect(chunkRanges(times, 5000)).toEqual([
      { start: 0, end: 2 },
      { start: 2, end: 5 },
    ]);
  });

  it('keeps growing a chunk until it has two distinct positions', () => {
    const same = (a: number, b: number) => a < 4 && b < 4; // fixes 0..3 are identical
    const r = chunkRanges(seconds(10), 2000, same);
    expect(r[0]).toEqual({ start: 0, end: 4 });
  });

  it('returns a single chunk for two fixes', () => {
    expect(chunkRanges([0, 1000], 5000)).toEqual([{ start: 0, end: 1 }]);
  });
});

describe('chunksInWindow', () => {
  const times = seconds(10);
  const ranges = chunkRanges(times, 3000); // [0-3] [3-6] [6-9]

  it('returns the chunks overlapping a time window', () => {
    expect(chunksInWindow(times, ranges, 3500, 4500)).toEqual([1]);
    expect(chunksInWindow(times, ranges, 2000, 7000)).toEqual([0, 1, 2]);
  });

  it('includes both chunks when the window touches a shared boundary', () => {
    expect(chunksInWindow(times, ranges, 3000, 3000)).toEqual([0, 1]);
  });

  it('returns nothing outside the flight', () => {
    expect(chunksInWindow(times, ranges, 20_000, 30_000)).toEqual([]);
  });
});
