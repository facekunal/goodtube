import "server-only";
import type { DatabaseSync } from "node:sqlite";

/**
 * One-tap follow of a video's channel. The channel then joins the seed list at the next ingest.
 * Idempotent. Returns false if the video is unknown.
 */
export function followChannelOf(db: DatabaseSync, videoId: string, now = new Date().toISOString()): boolean {
  const v = db.prepare("SELECT channel_id FROM videos WHERE video_id = ?").get(videoId) as { channel_id: string } | undefined;
  if (!v) return false;
  db.prepare("INSERT INTO followed_channels (channel_id, followed_at) VALUES (?, ?) ON CONFLICT(channel_id) DO NOTHING").run(v.channel_id, now);
  return true;
}
