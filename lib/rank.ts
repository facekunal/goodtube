import { isShort } from "./shorts";

export interface Candidate {
  videoId: string;
  channelId: string;
  durationSec: number | null;
  publishedAt: string;
  views: number | null;
  topicFit: number;
  quality: number;
  clickbait: boolean;
  topics: string[];
  channelWeight: number;
  channelMedianViews: number | null;
  /** 'seed' (default) or 'hn'. Hacker News finds are capped per page by RankOptions.maxHn. */
  source?: string;
}

export interface RankOptions {
  size: number;
  perChannelCap: number;
  shortsRatio: number;
  now?: number;
  topicWeights: Map<string, number>;
  /** Most Hacker News finds allowed on one page. Unlimited when omitted. */
  maxHn?: number;
}

const HALF_LIFE_DAYS = 3;

/** quality x topic_fit x recency_decay x channel_weight x topic_weight x (1 + engagement vs channel norm) */
export function scoreCandidate(c: Candidate, o: Pick<RankOptions, "now" | "topicWeights">): number {
  const ageDays = Math.max(0, ((o.now ?? Date.now()) - Date.parse(c.publishedAt)) / 86400e3);
  const recency = Math.pow(0.5, ageDays / HALF_LIFE_DAYS);
  const tw = c.topics.length ? c.topics.reduce((s, t) => s + (o.topicWeights.get(t) ?? 1), 0) / c.topics.length : 1;
  let engagement = 0;
  if (c.views != null && c.channelMedianViews && c.channelMedianViews > 0) {
    engagement = Math.max(-0.3, Math.min(0.5, Math.log(Math.max(c.views, 1) / c.channelMedianViews) / 4));
  }
  const clickbait = c.clickbait ? 0.3 : 1;
  return c.quality * c.topicFit * recency * c.channelWeight * tw * (1 + engagement) * clickbait;
}

/** Pick `size` items by score, respecting the per-channel cap and the Shorts/long ratio. */
export function rankAndMix(cands: Candidate[], o: RankOptions): Candidate[] {
  const scored = cands
    .map((c) => ({ c, s: scoreCandidate(c, o) }))
    .sort((a, b) => b.s - a.s)
    .map((x) => x.c);

  const perChannel = new Map<string, number>();
  const maxHn = o.maxHn ?? Infinity;
  let hnChosen = 0;
  const chosen: Candidate[] = [];
  const take = (pool: Candidate[], limit: number) => {
    for (const c of pool) {
      if (chosen.length >= o.size || limit <= 0) return;
      if (chosen.includes(c)) continue;
      const n = perChannel.get(c.channelId) ?? 0;
      if (n >= o.perChannelCap) continue;
      const hn = c.source === "hn";
      if (hn && hnChosen >= maxHn) continue;
      perChannel.set(c.channelId, n + 1);
      if (hn) hnChosen++;
      chosen.push(c);
      limit--;
    }
  };
  const shorts = scored.filter((c) => isShort({ durationSec: c.durationSec }));
  const longs = scored.filter((c) => !isShort({ durationSec: c.durationSec }));
  const shortTarget = Math.round(o.size * o.shortsRatio);
  take(shorts, shortTarget);
  take(longs, o.size - shortTarget);
  // Backfill if one kind ran short.
  take(scored, o.size - chosen.length);

  // Interleave by score order so Shorts are spread through the page, not clustered.
  const order = new Map(scored.map((c, i) => [c, i]));
  return chosen.sort((a, b) => order.get(a)! - order.get(b)!);
}
