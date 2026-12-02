import { beforeEach, describe, expect, it } from "vitest";
import { openDb } from "@/lib/db";
import { getFeed, setShortsRatio } from "@/lib/feed";
import { applyFeedback } from "@/lib/feedback";
import { rankAndMix, type Candidate } from "@/lib/rank";
import { runPipeline } from "@/lib/pipeline";

process.env.YOUTUBE_API_KEY = "k";
const NOW = Date.parse("2026-12-02T12:00:00Z");

function seed(n = 40) {
  const db = openDb(":memory:");
  const insCh = db.prepare("INSERT INTO channels (channel_id, handle, title) VALUES (?,?,?)");
  for (let c = 1; c <= 12; c++) insCh.run(`UC${c}`, `@c${c}`, `Chan ${c}`);
  const iv = db.prepare(
    "INSERT INTO videos (video_id, channel_id, title, published_at, duration_sec, views, embeddable, enriched_at, first_seen_at) VALUES (?,?,?,?,?,?,?,?,?)",
  );
  const is = db.prepare("INSERT INTO scores (video_id, topic_fit, quality, clickbait, topics, reason, scored_at) VALUES (?,?,?,?,?,?,?)");
  const t = new Date(NOW - 3600e3).toISOString();
  for (let i = 0; i < n; i++) {
    const id = `vid${String(i).padStart(3, "0")}`;
    iv.run(id, `UC${(i % 12) + 1}`, `Title ${i}`, t, i % 3 === 0 ? 45 : 600, 1000 + i, 1, t, t);
    is.run(id, 0.9, 0.5 + (i % 10) / 20, 0, JSON.stringify(["llm"]), "why " + i, t);
  }
  db.prepare("INSERT INTO settings (key, value) VALUES ('pipeline_completed_at', 'x')").run();
  return db;
}

describe("feed", () => {
  let db: ReturnType<typeof openDb>;
  beforeEach(() => {
    db = seed();
  });

  it("returns a finite page of 30 and caps items per channel", () => {
    const f = getFeed(db, NOW);
    if (f.status !== "ready") throw new Error("not ready");
    expect(f.items).toHaveLength(30);
    const per = new Map<string, number>();
    const chan = db.prepare("SELECT video_id, channel_id FROM videos").all() as { video_id: string; channel_id: string }[];
    const cm = new Map(chan.map((c) => [c.video_id, c.channel_id]));
    for (const it of f.items) per.set(cm.get(it.videoId)!, (per.get(cm.get(it.videoId)!) ?? 0) + 1);
    expect(Math.max(...per.values())).toBeLessThanOrEqual(3);
  });

  it("is stable within a day and does not repeat tomorrow", () => {
    const a = getFeed(db, NOW);
    const b = getFeed(db, NOW + 60e3);
    expect(b).toEqual(a);
    const tomorrow = getFeed(db, NOW + 86400e3);
    if (a.status !== "ready" || tomorrow.status !== "ready") throw new Error("not ready");
    const today = new Set(a.items.map((i) => i.videoId));
    expect(tomorrow.items.every((i) => !today.has(i.videoId))).toBe(true);
  });

  it("never shows a non-embeddable or unenriched video", () => {
    db.prepare("UPDATE videos SET embeddable = 0 WHERE video_id IN ('vid001','vid002')").run();
    db.prepare("INSERT INTO videos (video_id, channel_id, title, published_at, first_seen_at) VALUES ('raw','UC1','unenriched',?,?)").run(new Date(NOW).toISOString(), "x");
    db.prepare("INSERT INTO scores VALUES ('raw',1,1,0,'[\"llm\"]','r','x')").run();
    const f = getFeed(db, NOW);
    if (f.status !== "ready") throw new Error("not ready");
    const ids = f.items.map((i) => i.videoId);
    for (const bad of ["vid001", "vid002", "raw"]) expect(ids).not.toContain(bad);
  });

  it("hiding a channel removes it on the next load, even inside today's page", () => {
    const f = getFeed(db, NOW);
    if (f.status !== "ready") throw new Error("not ready");
    const victim = f.items[0].videoId;
    applyFeedback(db, victim, "hide_channel");
    const ch = (db.prepare("SELECT channel_id FROM videos WHERE video_id = ?").get(victim) as { channel_id: string }).channel_id;
    const after = getFeed(db, NOW);
    if (after.status !== "ready") throw new Error("not ready");
    const vids = new Set((db.prepare("SELECT video_id FROM videos WHERE channel_id = ?").all(ch) as { video_id: string }[]).map((r) => r.video_id));
    expect(after.items.some((i) => vids.has(i.videoId))).toBe(false);
  });

  it("reports building until the pipeline has completed", () => {
    const fresh = openDb(":memory:");
    expect(getFeed(fresh, NOW)).toEqual({ status: "building" });
  });

  it("reports empty (not building) once the pipeline ran and nothing qualifies", () => {
    const empty = openDb(":memory:");
    empty.prepare("INSERT INTO settings (key, value) VALUES ('pipeline_completed_at', 'x')").run();
    expect(getFeed(empty, NOW)).toEqual({ status: "empty" });
  });

  it("feedback moves channel and topic weights within bounds", () => {
    for (let i = 0; i < 30; i++) applyFeedback(db, "vid001", "less_like_this");
    const w = db.prepare("SELECT weight FROM topic_weights WHERE topic = 'llm'").get() as { weight: number };
    expect(w.weight).toBeCloseTo(0.3);
    const c = db.prepare("SELECT weight FROM channels WHERE channel_id = 'UC2'").get() as { weight: number };
    expect(c.weight).toBeGreaterThanOrEqual(0.3);
    expect(applyFeedback(db, "nope", "like")).toBe(false);
  });

  it("respects the shorts ratio", () => {
    const def = getFeed(db, NOW);
    if (def.status !== "ready") throw new Error("not ready");
    expect(def.items.filter((i) => i.isShort).length).toBe(9); // 0.3 * 30
    expect(def.items).toHaveLength(30);
  });
});

describe("shorts ratio setting", () => {
  it("is honoured, bounded by the per-channel cap", () => {
    const db = seed();
    setShortsRatio(db, 0.5);
    const f = getFeed(db, NOW);
    if (f.status !== "ready") throw new Error("not ready");
    expect(f.items.filter((i) => i.isShort).length).toBe(12); // target 15, 4 short channels x cap 3
    expect(f.items).toHaveLength(30);
  });
});

describe("rankAndMix", () => {
  const mk = (id: string, ch: string, q: number, dur = 600): Candidate => ({
    videoId: id, channelId: ch, durationSec: dur, publishedAt: new Date(NOW).toISOString(), views: null,
    topicFit: 1, quality: q, clickbait: false, topics: [], channelWeight: 1, channelMedianViews: null,
  });
  it("demotes clickbait and orders by score", () => {
    const a = { ...mk("a", "c1", 0.9), clickbait: true };
    const b = mk("b", "c2", 0.5);
    const out = rankAndMix([a, b], { size: 2, perChannelCap: 3, shortsRatio: 0, now: NOW, topicWeights: new Map() });
    expect(out.map((c) => c.videoId)).toEqual(["b", "a"]);
  });
});

describe("pipeline lock", () => {
  it("does not overlap runs", async () => {
    const db = openDb(":memory:");
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const f = (async () => { await gate; return new Response("{}"); }) as unknown as typeof fetch;
    const scorer = { messages: { create: async () => ({ stop_reason: "end_turn", content: [] }) as never } };
    const first = runPipeline(db, { seed: [{ handle: "@x" }], fetch: f, scorer });
    const second = await runPipeline(db, { seed: [], fetch: f, scorer });
    expect(second.skipped).toBe(true);
    release();
    expect((await first).skipped).toBe(false);
  });
});
