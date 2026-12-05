/**
 * Shorts detection, isolated so the strategy can be swapped.
 * A Short is up to 3 minutes long and not landscape (vertical or square).
 * Orientation comes from the videos.list player size; when it is unknown, length alone decides.
 */
export const SHORTS_MAX_SEC = 180;

export function isShort(v: { durationSec: number | null; vertical?: number | null }): boolean {
  return v.durationSec != null && v.durationSec > 0 && v.durationSec <= SHORTS_MAX_SEC && v.vertical !== 0;
}
