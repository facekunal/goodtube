import "server-only";
import type { DatabaseSync } from "node:sqlite";

export type FeedbackKind = "like" | "dislike" | "less_like_this" | "hide_channel";
export const FEEDBACK_KINDS: readonly FeedbackKind[] = ["like", "dislike", "less_like_this", "hide_channel"];

const MIN_W = 0.3;
const MAX_W = 2;
// [channel multiplier, topic multiplier]
const EFFECT: Record<FeedbackKind, [number, number]> = {
  like: [1.1, 1.1],
  dislike: [0.9, 0.9],
  less_like_this: [0.9, 0.75],
  hide_channel: [1, 1],
};
const clamp = (n: number) => Math.min(MAX_W, Math.max(MIN_W, n));

/** Store feedback locally and fold it into channel and topic weights. Ranking reads the weights at query time. */
export function applyFeedback(db: DatabaseSync, videoId: string, kind: FeedbackKind): boolean {
  const v = db
    .prepare("SELECT v.channel_id, s.topics FROM videos v LEFT JOIN scores s ON s.video_id = v.video_id WHERE v.video_id = ?")
    .get(videoId) as { channel_id: string; topics: string | null } | undefined;
  if (!v) return false;
  db.prepare("INSERT INTO feedback (video_id, kind, created_at) VALUES (?, ?, ?)").run(videoId, kind, new Date().toISOString());
  if (kind === "hide_channel") {
    db.prepare("UPDATE channels SET hidden = 1 WHERE channel_id = ?").run(v.channel_id);
    return true;
  }
  const [cm, tm] = EFFECT[kind];
  const ch = db.prepare("SELECT weight FROM channels WHERE channel_id = ?").get(v.channel_id) as { weight: number };
  db.prepare("UPDATE channels SET weight = ? WHERE channel_id = ?").run(clamp(ch.weight * cm), v.channel_id);
  const topics: string[] = v.topics ? JSON.parse(v.topics) : [];
  const get = db.prepare("SELECT weight FROM topic_weights WHERE topic = ?");
  const put = db.prepare(
    "INSERT INTO topic_weights (topic, weight) VALUES (?, ?) ON CONFLICT(topic) DO UPDATE SET weight = excluded.weight",
  );
  for (const t of topics) {
    const cur = (get.get(t) as { weight: number } | undefined)?.weight ?? 1;
    put.run(t, clamp(cur * tm));
  }
  return true;
}
