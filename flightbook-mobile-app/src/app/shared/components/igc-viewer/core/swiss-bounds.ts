/**
 * Coverage of the swisstopo data the 3D viewer uses (Switzerland plus a margin).
 * Pure and Cesium-free: the flight form imports it to decide whether to offer the
 * viewer at all, so it must not pull the engine into that chunk.
 */
export const SWISS_BOUNDS = { west: 5.8, south: 45.7, east: 10.6, north: 47.9 } as const;

export interface LatLonPoint {
  latitude: number;
  longitude: number;
}

/** True when the track's bounding box overlaps the swisstopo coverage. */
export function trackIntersectsSwitzerland(fixes: readonly LatLonPoint[] | null | undefined): boolean {
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLon = Infinity;
  let maxLon = -Infinity;
  for (const f of fixes ?? []) {
    if (!Number.isFinite(f.latitude) || !Number.isFinite(f.longitude)) continue;
    if (f.latitude < minLat) minLat = f.latitude;
    if (f.latitude > maxLat) maxLat = f.latitude;
    if (f.longitude < minLon) minLon = f.longitude;
    if (f.longitude > maxLon) maxLon = f.longitude;
  }
  if (minLat > maxLat) return false; // no usable fix
  return (
    minLat <= SWISS_BOUNDS.north &&
    maxLat >= SWISS_BOUNDS.south &&
    minLon <= SWISS_BOUNDS.east &&
    maxLon >= SWISS_BOUNDS.west
  );
}
