/**
 * Shorts detection, isolated so the strategy can be swapped.
 * Current: duration heuristic (Shorts can be up to 3 minutes).
 * Enhancement hook: a UUSH playlist membership check can replace/augment this.
 */
export const SHORTS_MAX_SEC = 180;

export function isShort(v: { durationSec: number | null }): boolean {
  return v.durationSec != null && v.durationSec > 0 && v.durationSec <= SHORTS_MAX_SEC;
}
