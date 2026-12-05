import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { openDb } from "@/lib/db";
import { getFeed } from "@/lib/feed";
import { enrichVideos } from "@/lib/ingest";
import { rankAndMix, type Candidate } from "@/lib/rank";
import { isShort } from "@/lib/shorts";
import { fetchVideoDetails } from "@/lib/youtube";

process.env.YOUTUBE_API_KEY = "test-key";

// videos.list returns player dimensions as strings when maxHeight is set.
const SIZES: Record<string, [string, string] | null> = { wide: ["1778", "1000"], tall: ["563", "1000"], square: ["1000", "1000"], nosize: null };

function fakeApi(calls: string[]): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    calls.push(url.href);
    const items = url
      .searchParams.get("id")!
      .split(",")
      .filter((id) => id in SIZES)
      .map((id) => ({
        id,
        contentDetails: { duration: "PT2M53S" },
        status: { embeddable: true },
        player: SIZES[id] ? { embedWidth: SIZES[id]![0], embedHeight: SIZES[id]![1] } : {},
      }));
    return Response.json({ items });
  }) as typeof fetch;
}

const old = new Date(Date.now() - 30 * 86400e3).toISOString();
const insert = (db: DatabaseSync, id: string) =>
  db.prepare("INSERT INTO videos (video_id, channel_id, title, published_at, first_seen_at) VALUES (?, 'UC1', 't', ?, ?)").run(id, old, old);

describe("landscape videos are not Shorts", () => {
  it("reads the orientation from the same videos.list call", async () => {
    const calls: string[] = [];
    const got = await fetchVideoDetails(Object.keys(SIZES), fakeApi(calls));
    expect(calls).toHaveLength(1);
    expect(new URL(calls[0]).searchParams.get("part")).toContain("player");
    expect(new URL(calls[0]).searchParams.get("maxHeight")).toBeTruthy();
    expect(got.map((d) => d.vertical)).toEqual([false, true, true, null]);
  });

  it("treats a short landscape video as a normal video, and unknown orientation by length", () => {
    expect(isShort({ durationSec: 173, vertical: 0 })).toBe(false);
    expect(isShort({ durationSec: 173, vertical: 1 })).toBe(true);
    expect(isShort({ durationSec: 173, vertical: null })).toBe(true);
    expect(isShort({ durationSec: 600, vertical: 1 })).toBe(false);
  });

  it("stores the orientation and does not fetch again, even when it is unknown or the video is gone", async () => {
    const db = openDb(":memory:");
    for (const id of ["wide", "tall", "nosize", "gone"]) insert(db, id);
    const calls: string[] = [];
    await enrichVideos(db, fakeApi(calls));
    await enrichVideos(db, fakeApi(calls));
    expect(calls).toHaveLength(1);
    const rows = db.prepare("SELECT video_id, vertical FROM videos ORDER BY video_id").all();
    expect(rows).toEqual([
      { video_id: "gone", vertical: null },
      { video_id: "nosize", vertical: null },
      { video_id: "tall", vertical: 1 },
      { video_id: "wide", vertical: 0 },
    ]);
  });

  it("shows it as a normal video in the feed", async () => {
    const db = openDb(":memory:");
    db.prepare("INSERT INTO channels (channel_id, handle, title) VALUES ('UC1','@a','A')").run();
    const now = new Date();
    for (const id of ["wide", "tall"]) {
      insert(db, id);
      db.prepare("UPDATE videos SET published_at = ? WHERE video_id = ?").run(now.toISOString(), id);
      db.prepare("INSERT INTO scores (video_id, topic_fit, quality, clickbait, topics, reason, scored_at) VALUES (?,1,1,0,'[]','',?)").run(id, old);
    }
    await enrichVideos(db, fakeApi([]));
    db.prepare("INSERT INTO settings (key, value) VALUES ('pipeline_completed_at', 'x')").run();
    const f = getFeed(db, now.getTime());
    if (f.status !== "ready") throw new Error("not ready");
    expect(Object.fromEntries(f.items.map((i) => [i.videoId, i.isShort]))).toEqual({ wide: false, tall: true });
  });

  it("does not count it toward the Shorts share", () => {
    const mk = (id: string, q: number, vertical: number): Candidate => ({
      videoId: id, channelId: id, durationSec: 100, vertical, publishedAt: new Date().toISOString(), views: null,
      topicFit: 1, quality: q, clickbait: false, topics: [], channelWeight: 1, channelMedianViews: null,
    });
    const out = rankAndMix([mk("wide", 0.9, 0), mk("tall", 0.5, 1)], { size: 1, perChannelCap: 3, shortsRatio: 1, topicWeights: new Map() });
    expect(out.map((c) => c.videoId)).toEqual(["tall"]);
  });
});

describe("upgrading an existing database", () => {
  it("adds the column once and queues only short videos to be checked again", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "goodtube-"));
    const file = path.join(dir, "old.db");
    const before = new DatabaseSync(file);
    before.exec(
      "CREATE TABLE videos (video_id TEXT PRIMARY KEY, channel_id TEXT NOT NULL, title TEXT NOT NULL, published_at TEXT NOT NULL, views INTEGER, likes INTEGER, duration_sec INTEGER, embeddable INTEGER NOT NULL DEFAULT 0, enriched_at TEXT, first_seen_at TEXT NOT NULL)",
    );
    const add = before.prepare("INSERT INTO videos VALUES (?, 'UC1', 't', 'p', 1, 1, ?, 1, 'done', 'f')");
    add.run("short", 100);
    add.run("long", 600);
    before.close();

    const read = (db: DatabaseSync) => db.prepare("SELECT video_id, enriched_at, vertical, embeddable FROM videos ORDER BY video_id").all();
    const first = openDb(file);
    expect(read(first)).toEqual([
      { video_id: "long", enriched_at: "done", vertical: null, embeddable: 1 },
      { video_id: "short", enriched_at: null, vertical: null, embeddable: 1 },
    ]);
    first.exec("UPDATE videos SET enriched_at = 'again'");
    first.close();

    const second = openDb(file);
    expect(read(second).map((r) => r.enriched_at)).toEqual(["again", "again"]);
    second.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
