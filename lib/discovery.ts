import "server-only";
import type { DatabaseSync } from "node:sqlite";
import { fetchHnVideoIds } from "./hn";
import { fetchVideoDetails, type Fetch } from "./youtube";

/**
 * Adds videos linked from Hacker News. Only videos from channels that are neither seed, followed nor hidden.
 * A discovered channel gets a row with no handle, so ingest does not poll its feed; it is polled once followed.
 * Videos are stored with source = 'hn' and go through the same enrich, score and feed filters as seed videos.
 * Fails closed: a video that is missing from YouTube's answer, not embeddable, or missing details is not stored.
 */
export async function discoverFromHn(
  db: DatabaseSync,
  f: Fetch = fetch,
  now = Date.now(),
): Promise<{ found: number; added: number; skipped: number; failed: boolean }> {
  let ids: string[];
  try {
    ids = await fetchHnVideoIds(now, f);
  } catch {
    return { found: 0, added: 0, skipped: 0, failed: true };
  }
  const known = db.prepare("SELECT 1 FROM videos WHERE video_id = ?");
  const fresh = ids.filter((id) => !known.get(id));
  const channel = db.prepare(
    `SELECT c.hidden, EXISTS (SELECT 1 FROM followed_channels f WHERE f.channel_id = c.channel_id) AS followed,
            c.handle IS NOT NULL AS seed
     FROM channels c WHERE c.channel_id = ?`,
  );
  const insChannel = db.prepare("INSERT INTO channels (channel_id, handle, title) VALUES (?, NULL, ?) ON CONFLICT(channel_id) DO NOTHING");
  const insVideo = db.prepare(
    `INSERT INTO videos (video_id, channel_id, title, published_at, views, likes, duration_sec, vertical, embeddable, enriched_at, first_seen_at, source)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 'hn') ON CONFLICT(video_id) DO NOTHING`,
  );
  let added = 0;
  let skipped = 0;
  for (let i = 0; i < fresh.length; i += 50) {
    let details;
    try {
      details = await fetchVideoDetails(fresh.slice(i, i + 50), f);
    } catch {
      return { found: ids.length, added, skipped, failed: true }; // retried next run: these ids are still unknown
    }
    const stamp = new Date().toISOString();
    for (const d of details) {
      if (!d.embeddable || !d.channelId || !d.title || !d.publishedAt) {
        skipped++;
        continue;
      }
      const ch = channel.get(d.channelId) as { hidden: number; followed: number; seed: number } | undefined;
      if (ch && (ch.hidden === 1 || ch.followed === 1 || ch.seed === 1)) {
        skipped++;
        continue;
      }
      if (!ch) insChannel.run(d.channelId, d.channelTitle ?? d.channelId);
      added += Number(insVideo.run(d.videoId, d.channelId, d.title, d.publishedAt, d.views, d.likes, d.durationSec, d.vertical == null ? null : Number(d.vertical), stamp, stamp).changes);
    }
  }
  return { found: ids.length, added, skipped, failed: false };
}
