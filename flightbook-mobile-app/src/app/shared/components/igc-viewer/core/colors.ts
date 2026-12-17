/** Climb-rate to color mapping. Pure: no Cesium dependency. */

export type Rgb = readonly [number, number, number];
export type Rgba = [number, number, number, number];

export interface VarioStop {
  vario: number;
  rgb: Rgb;
}

/** Color stops (m/s → linear RGB 0..1), ascending by vario. */
export const VARIO_STOPS: readonly VarioStop[] = [
  { vario: -3, rgb: [0.86, 0.08, 0.08] }, // strong sink: red
  { vario: -1, rgb: [1.0, 0.55, 0.1] }, // light sink: orange
  { vario: 0, rgb: [0.93, 0.93, 0.93] }, // neutral: light grey
  { vario: 1, rgb: [0.62, 0.9, 0.55] }, // weak lift: light green
  { vario: 4, rgb: [0.0, 0.8, 0.12] }, // strong lift: saturated green
];

export function varioToRgba(vario: number): Rgba {
  const v = Number.isFinite(vario) ? vario : 0;
  const first = VARIO_STOPS[0]!;
  const last = VARIO_STOPS[VARIO_STOPS.length - 1]!;
  if (v <= first.vario) return [...first.rgb, 1];
  if (v >= last.vario) return [...last.rgb, 1];
  for (let i = 1; i < VARIO_STOPS.length; i++) {
    const hi = VARIO_STOPS[i]!;
    if (v <= hi.vario) {
      const lo = VARIO_STOPS[i - 1]!;
      const t = (v - lo.vario) / (hi.vario - lo.vario);
      return [
        lo.rgb[0] + (hi.rgb[0] - lo.rgb[0]) * t,
        lo.rgb[1] + (hi.rgb[1] - lo.rgb[1]) * t,
        lo.rgb[2] + (hi.rgb[2] - lo.rgb[2]) * t,
        1,
      ];
    }
  }
  return [...last.rgb, 1];
}

export function varioToCss(vario: number): string {
  const [r, g, b] = varioToRgba(vario);
  return `rgb(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)})`;
}
