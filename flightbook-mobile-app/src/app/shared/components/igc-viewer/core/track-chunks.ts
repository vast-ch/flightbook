/**
 * Splits the track into short time chunks (index ranges sharing their boundary
 * vertex) so parts of the single track primitive can be hidden per instance,
 * e.g. the segment right around the eye in pilot view. Pure.
 */

export interface ChunkRange {
  /** First fix index (inclusive). */
  start: number;
  /** Last fix index (inclusive); equals the next chunk's start. */
  end: number;
}

/**
 * Chunks of at least `chunkMs` duration. A chunk is only closed once it holds
 * two distinct positions (`same(a, b)` says fixes a and b coincide), so every
 * chunk yields a drawable polyline. A short tail is merged into the last chunk.
 */
export function chunkRanges(
  times: number[],
  chunkMs: number,
  same: (a: number, b: number) => boolean = () => false,
): ChunkRange[] {
  const n = times.length;
  const ranges: ChunkRange[] = [];
  if (n < 2) return ranges;
  let start = 0;
  let distinct = false;
  for (let i = 1; i < n; i++) {
    if (!distinct && !same(start, i)) distinct = true;
    if (distinct && times[i]! - times[start]! >= chunkMs) {
      ranges.push({ start, end: i });
      start = i;
      distinct = false;
    }
  }
  if (start < n - 1) {
    const last = ranges[ranges.length - 1];
    const short = times[n - 1]! - times[start]! < chunkMs / 2;
    if (last && (short || !distinct)) last.end = n - 1;
    else ranges.push({ start, end: n - 1 });
  }
  return ranges;
}

/** Indices of the chunks whose time span overlaps [fromMs, toMs]. */
export function chunksInWindow(
  times: number[],
  ranges: ChunkRange[],
  fromMs: number,
  toMs: number,
): number[] {
  // first chunk that ends at or after `fromMs`
  let lo = 0;
  let hi = ranges.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (times[ranges[mid]!.end]! < fromMs) lo = mid + 1;
    else hi = mid;
  }
  const out: number[] = [];
  for (let k = lo; k < ranges.length && times[ranges[k]!.start]! <= toMs; k++) out.push(k);
  return out;
}
