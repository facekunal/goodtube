import "server-only";
import type { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import { fetchFeed, fetchVideoDetails, resolveHandle, type Fetch } from "./youtube";

interface SeedFile {
  channels: { handle: string; topic?: string }[];
}

export function loadSeed(file = path.join(process.cwd(), "data", "seed-channels.json")): SeedFile["channels"] {
  return (JSON.parse(fs.readFileSync(file, "utf8")) as SeedFile).channels;
}

/** Resolve any seed handle not yet in the channels table. Failures are skipped, not fatal. */
export async function syncChannels(
  db: DatabaseSync,
  seed: SeedFile["channels"],
  f: Fetch = fetch,
): Promise<{ resolved: number; failed: string[] }> {
  const known = db.prepare("SELECT 1 FROM channels WHERE handle = ?");
  // A channel first found through discovery has no handle yet: give it one when it joins the seed list.
  const insert = db.prepare(
    "INSERT INTO channels (channel_id, handle, title, topic_note) VALUES (?, ?, ?, ?) ON CONFLICT(channel_id) DO UPDATE SET handle = excluded.handle, topic_note = excluded.topic_note",
  );
  let resolved = 0;
  const failed: string[] = [];
  for (const c of seed) {
    if (known.get(c.handle)) continue;
    try {
      const r = await resolveHandle(c.handle, f);
      if (!r) throw new Error("not found");
      insert.run(r.channelId, c.handle, r.title, c.topic ?? null);
      resolved++;
    } catch {
      failed.push(c.handle);
    }
  }
  return { resolved, failed };
}

/** Read every channel's RSS feed and insert unseen videos. Idempotent on video_id. */
export async function ingestFeeds(db: DatabaseSync, f: Fetch = fetch): Promise<{ added: number; failedFeeds: number }> {
  // Seed channels plus followed ones. Discovered channels stay out of polling until they are followed.
  const channels = db
    .prepare(
      `SELECT c.channel_id FROM channels c
       WHERE c.handle IS NOT NULL OR EXISTS (SELECT 1 FROM followed_channels f WHERE f.channel_id = c.channel_id)`,
    )
    .all() as { channel_id: string }[];
  const insert = db.prepare(
    "INSERT INTO videos (video_id, channel_id, title, published_at, first_seen_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(video_id) DO NOTHING",
  );
  let added = 0;
  let failedFeeds = 0;
  const now = new Date().toISOString();
  for (const { channel_id } of channels) {
    try {
      for (const e of await fetchFeed(channel_id, f)) {
        added += Number(insert.run(e.videoId, channel_id, e.title, e.publishedAt, now).changes);
      }
    } catch {
      failedFeeds++; // One bad feed must not stop the run.
    }
  }
  return { added, failedFeeds };
}

const REFRESH_WINDOW_DAYS = 3;
const REFRESH_AFTER_HOURS = 6;

/**
 * Fill views/likes/duration/embeddable/orientation. Fails closed: a video missing from the API response
 * (private, deleted) is stamped enriched with embeddable = 0 and never qualifies for the feed.
 * Stats are refreshed only for recent videos so quota stays flat as the table grows.
 */
export async function enrichVideos(db: DatabaseSync, f: Fetch = fetch): Promise<{ calls: number; failedBatches: number }> {
  const now = Date.now();
  const staleBefore = new Date(now - REFRESH_AFTER_HOURS * 3600e3).toISOString();
  const recentAfter = new Date(now - REFRESH_WINDOW_DAYS * 86400e3).toISOString();
  const ids = (
    db
      .prepare(
        `SELECT video_id FROM videos
         WHERE enriched_at IS NULL OR (published_at > ? AND enriched_at < ?)
         ORDER BY published_at DESC`,
      )
      .all(recentAfter, staleBefore) as { video_id: string }[]
  ).map((r) => r.video_id);

  const upd = db.prepare(
    "UPDATE videos SET views = ?, likes = ?, duration_sec = ?, embeddable = ?, vertical = COALESCE(?, vertical), enriched_at = ? WHERE video_id = ?",
  );
  const missing = db.prepare("UPDATE videos SET embeddable = 0, enriched_at = ? WHERE video_id = ?");
  let calls = 0;
  let failedBatches = 0;
  for (let i = 0; i < ids.length; i += 50) {
    const batch = ids.slice(i, i + 50);
    let details;
    try {
      details = await fetchVideoDetails(batch, f);
    } catch {
      failedBatches++; // enriched_at stays unset for these, so they are retried next run
      continue;
    }
    calls++;
    const stamp = new Date().toISOString();
    const got = new Set<string>();
    for (const d of details) {
      got.add(d.videoId);
      upd.run(d.views, d.likes, d.durationSec, d.embeddable ? 1 : 0, d.vertical == null ? null : Number(d.vertical), stamp, d.videoId);
    }
    for (const id of batch) if (!got.has(id)) missing.run(stamp, id);
  }
  return { calls, failedBatches };
}
