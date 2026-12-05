import "server-only";
import type { DatabaseSync } from "node:sqlite";
import { rankAndMix, type Candidate } from "./rank";
import { isShort } from "./shorts";
import { hasCompletedOnce, isPipelineRunning } from "./pipeline";
import { MIN_DURATION_SEC } from "./scoring";

export const FEED_SIZE = 30;
export const PER_CHANNEL_CAP = 3;
// Hacker News finds are a side channel: at most this many on one day's page.
export const HN_MAX_PER_PAGE = 6;
const RECENT_DAYS = 14;

export interface FeedItem {
  videoId: string;
  title: string;
  channel: string;
  channelId: string;
  thumbnail: string;
  isShort: boolean;
  durationSec: number | null;
  /** Found through Hacker News rather than a followed channel. The UI labels it and offers Follow channel. */
  fromHn: boolean;
}

export type FeedResult = { status: "building" } | { status: "empty" } | { status: "ready"; date: string; items: FeedItem[] };

export function localDate(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function getShortsRatio(db: DatabaseSync): number {
  const r = db.prepare("SELECT value FROM settings WHERE key = 'shorts_ratio'").get() as { value: string } | undefined;
  const n = r ? Number(r.value) : NaN;
  return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0.3;
}

export function setShortsRatio(db: DatabaseSync, ratio: number): void {
  db.prepare("INSERT INTO settings (key, value) VALUES ('shorts_ratio', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(
    String(Math.min(1, Math.max(0, ratio))),
  );
}

function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

/** Eligibility is enforced here, in the query: fail-closed on embeddable, hidden, seen, disliked, too short. */
function loadCandidates(db: DatabaseSync, now: number): Candidate[] {
  const since = new Date(now - RECENT_DAYS * 86400e3).toISOString();
  const rows = db
    .prepare(
      `SELECT v.video_id, v.channel_id, v.duration_sec, v.vertical, v.published_at, v.views, v.source,
              s.topic_fit, s.quality, s.clickbait, s.topics, c.weight AS channel_weight
       FROM videos v
       JOIN scores s ON s.video_id = v.video_id
       JOIN channels c ON c.channel_id = v.channel_id
       WHERE v.embeddable = 1 AND v.duration_sec >= ? AND c.hidden = 0 AND v.published_at > ?
         AND v.video_id NOT IN (SELECT video_id FROM seen)
         AND v.video_id NOT IN (SELECT video_id FROM feedback WHERE kind IN ('dislike', 'less_like_this'))`,
    )
    .all(MIN_DURATION_SEC, since) as Record<string, unknown>[];

  const byChannel = new Map<string, number[]>();
  const allViews = db.prepare("SELECT channel_id, views FROM videos WHERE views IS NOT NULL").all() as { channel_id: string; views: number }[];
  for (const r of allViews) (byChannel.get(r.channel_id) ?? byChannel.set(r.channel_id, []).get(r.channel_id)!).push(r.views);
  const medians = new Map([...byChannel].map(([k, v]) => [k, median(v)]));

  return rows.map((r) => ({
    videoId: r.video_id as string,
    channelId: r.channel_id as string,
    durationSec: r.duration_sec as number | null,
    vertical: r.vertical as number | null,
    publishedAt: r.published_at as string,
    views: r.views as number | null,
    topicFit: r.topic_fit as number,
    quality: r.quality as number,
    clickbait: r.clickbait === 1,
    topics: JSON.parse(r.topics as string) as string[],
    channelWeight: r.channel_weight as number,
    channelMedianViews: medians.get(r.channel_id as string) ?? null,
    source: r.source as string,
  }));
}

function loadTopicWeights(db: DatabaseSync): Map<string, number> {
  const rows = db.prepare("SELECT topic, weight FROM topic_weights").all() as { topic: string; weight: number }[];
  return new Map(rows.map((r) => [r.topic, r.weight]));
}

/** Today's finite page. Built once per day, persisted, and the picks are marked seen so they never repeat. */
export function getFeed(db: DatabaseSync, now = Date.now()): FeedResult {
  const date = localDate(new Date(now));
  const existing = db.prepare("SELECT 1 FROM daily_picks WHERE pick_date = ?").get(date);
  if (!existing) {
    if (isPipelineRunning() || !hasCompletedOnce(db)) return { status: "building" };
    const picks = rankAndMix(loadCandidates(db, now), {
      size: FEED_SIZE,
      perChannelCap: PER_CHANNEL_CAP,
      shortsRatio: getShortsRatio(db),
      now,
      topicWeights: loadTopicWeights(db),
      maxHn: HN_MAX_PER_PAGE,
    });
    if (picks.length === 0) return { status: "empty" };
    const insPick = db.prepare("INSERT INTO daily_picks (pick_date, video_id, position) VALUES (?, ?, ?)");
    const insSeen = db.prepare("INSERT INTO seen (video_id, seen_on) VALUES (?, ?) ON CONFLICT(video_id) DO NOTHING");
    db.exec("BEGIN");
    try {
      picks.forEach((p, i) => {
        insPick.run(date, p.videoId, i);
        insSeen.run(p.videoId, date);
      });
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  }
  // Read path applies hidden/embeddable/feedback filters again, so hiding a channel takes effect inside today's page.
  const rows = db
    .prepare(
      `SELECT v.video_id, v.title, v.duration_sec, v.vertical, v.source, c.channel_id, c.title AS channel
       FROM daily_picks p
       JOIN videos v ON v.video_id = p.video_id
       JOIN channels c ON c.channel_id = v.channel_id
       WHERE p.pick_date = ? AND c.hidden = 0 AND v.embeddable = 1
         AND v.video_id NOT IN (SELECT video_id FROM feedback WHERE kind IN ('dislike', 'less_like_this'))
       ORDER BY p.position`,
    )
    .all(date) as { video_id: string; title: string; duration_sec: number | null; vertical: number | null; source: string; channel_id: string; channel: string }[];
  return {
    status: "ready",
    date,
    items: rows.map((r) => ({
      videoId: r.video_id,
      title: r.title,
      channel: r.channel,
      channelId: r.channel_id,
      thumbnail: `https://i.ytimg.com/vi/${r.video_id}/hqdefault.jpg`,
      isShort: isShort({ durationSec: r.duration_sec, vertical: r.vertical }),
      durationSec: r.duration_sec,
      fromHn: r.source === "hn",
    })),
  };
}
