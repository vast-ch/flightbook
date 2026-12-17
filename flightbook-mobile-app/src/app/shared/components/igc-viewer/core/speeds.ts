/** Playback speed multipliers offered by the 3D viewer. */
export const SPEEDS = [1, 2, 5, 10, 20, 50, 100] as const;
export type Speed = (typeof SPEEDS)[number];
