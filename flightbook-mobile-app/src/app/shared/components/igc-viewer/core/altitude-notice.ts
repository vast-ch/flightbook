/**
 * Which altitude corrections are large enough to tell the pilot about. Returns
 * translation keys (under `flight.viewer3d.notice.*`) with their parameters;
 * the component translates and joins them.
 */
import type { AltitudeProfile } from './altitude';

/** Only mention a correction above this size (m). */
export const NOTICE_THRESHOLD_M = 10;

export interface AltitudeNotice {
  key: string;
  params?: Record<string, string>;
}

export function altitudeNotices(p: AltitudeProfile): AltitudeNotice[] {
  const notices: AltitudeNotice[] = [];
  if (p.launchIndex === 0 && Math.abs(p.offset) > NOTICE_THRESHOLD_M) {
    notices.push({ key: 'airStart', params: { offset: signed(p.offset) } });
  } else if (p.lift > NOTICE_THRESHOLD_M) {
    notices.push({ key: 'raised', params: { lift: p.lift.toFixed(0) } });
  } else if (p.offsetClamped) {
    notices.push({ key: 'clamped', params: { offset: signed(p.offset) } });
  }
  if (p.landingOffset !== null && Math.abs(p.landingOffset - p.offset) > NOTICE_THRESHOLD_M) {
    const delta = signed(p.landingOffset - p.offset);
    notices.push(
      p.model === 'scale'
        ? { key: 'driftScale', params: { delta, scale: p.scale!.toFixed(3) } }
        : { key: 'driftTime', params: { delta } },
    );
  }
  if (p.maxClearanceLift > NOTICE_THRESHOLD_M) {
    notices.push({ key: 'clearance', params: { lift: p.maxClearanceLift.toFixed(0) } });
  }
  if (p.series === 'baro') notices.push({ key: 'baro' });
  return notices;
}

function signed(v: number): string {
  return `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(0)}`;
}
