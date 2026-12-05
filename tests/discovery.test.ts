import { beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import { openDb } from "@/lib/db";
import { discoverFromHn } from "@/lib/discovery";
import { hnDiscoveryEnabled } from "@/lib/config";
import { fetchHnVideoIds, youtubeIdFromUrl } from "@/lib/hn";
import { followChannelOf } from "@/lib/follow";
import { ingestFeeds } from "@/lib/ingest";
import { rankAndMix, type Candidate } from "@/lib/rank";
import { runPipeline } from "@/lib/pipeline";

process.env.YOUTUBE_API_KEY = "test-key";
const NOW = Date.parse("2026-12-04T12:00:00Z");
const feedXml = fs.readFileSync(new URL("./fixtures/feed.xml", import.meta.url), "utf8");

const HN_URLS = [
  "https://www.youtube.com/watch?v=HNAAAAAAAAA",
  "https://youtu.be/HNBBBBBBBBB",
  "https://www.youtube.com/watch?v=HNHIDDEN111",
  "https://www.youtube.com/watch?v=HNPRIVATE11",
  "https://www.youtube.com/watch?v=HNSEEDVID11",
  "https://example.com/not-youtube",
];

/** Video details. Channel UCH1 is new, UCHID is hidden, UCSEED is a seed channel. HNPRIVATE11 is absent. */
const DETAILS: Record<string, { channelId: string; embeddable: boolean }> = {
  HNAAAAAAAAA: { channelId: "UCH1", embeddable: true },
  HNBBBBBBBBB: { channelId: "UCH1", embeddable: true },
  HNHIDDEN111: { channelId: "UCHID", embeddable: true },
  HNSEEDVID11: { channelId: "UCSEED", embeddable: true },
};

function fakeFetch(calls: string[], opts: { hnDown?: boolean } = {}): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    if (url.includes("hn.algolia.com")) {
      if (opts.hnDown) return new Response("down", { status: 500 });
      return Response.json({
        hits: [
          { url: HN_URLS[0], points: 50 },
          { url: HN_URLS[1], points: 40 },
          { url: HN_URLS[2], points: 30 },
          { url: HN_URLS[3], points: 20 },
          { url: HN_URLS[4], points: 10 },
          { url: HN_URLS[5], points: 99 },
          { url: HN_URLS[0], points: 5 },
        ],
      });
    }
    if (url.includes("feeds/videos.xml")) return new Response(feedXml);
    if (url.includes("/videos?")) {
      const ids = new URL(url).searchParams.get("id")!.split(",");
      const items = ids
        .filter((id) => DETAILS[id])
        .map((id) => ({
          id,
          snippet: { title: `Title ${id}`, channelId: DETAILS[id].channelId, channelTitle: `Chan ${DETAILS[id].channelId}`, publishedAt: "2026-12-03T10:00:00Z" },
          contentDetails: { duration: "PT12M5S" },
          statistics: { viewCount: "300", likeCount: "9" },
          status: { embeddable: DETAILS[id].embeddable },
          // HNAAAAAAAAA is landscape, HNBBBBBBBBB is vertical.
          player: id === "HNAAAAAAAAA" ? { embedWidth: "1778", embedHeight: "1000" } : { embedWidth: "563", embedHeight: "1000" },
        }));
      return Response.json({ items });
    }
    return new Response("nope", { status: 404 });
  }) as typeof fetch;
}

function withSeedDb() {
  const db = openDb(":memory:");
  db.prepare("INSERT INTO channels (channel_id, handle, title, hidden) VALUES ('UCSEED','@seed','Seed',0)").run();
  db.prepare("INSERT INTO channels (channel_id, handle, title, hidden) VALUES ('UCHID','@hidden','Hidden',1)").run();
  return db;
}

describe("youtubeIdFromUrl", () => {
  it("reads watch, Shorts and youtu.be links and rejects everything else", () => {
    expect(youtubeIdFromUrl("https://www.youtube.com/watch?v=HNAAAAAAAAA&t=10")).toBe("HNAAAAAAAAA");
    expect(youtubeIdFromUrl("https://m.youtube.com/watch?v=HNAAAAAAAAA")).toBe("HNAAAAAAAAA");
    expect(youtubeIdFromUrl("https://www.youtube.com/shorts/HNAAAAAAAAA?feature=share")).toBe("HNAAAAAAAAA");
    expect(youtubeIdFromUrl("https://youtu.be/HNAAAAAAAAA")).toBe("HNAAAAAAAAA");
    expect(youtubeIdFromUrl("https://www.youtube.com/channel/UCxyz")).toBeNull();
    expect(youtubeIdFromUrl("https://example.com/watch?v=HNAAAAAAAAA")).toBeNull();
    expect(youtubeIdFromUrl("not a url")).toBeNull();
  });
});

describe("fetchHnVideoIds", () => {
  it("returns unique video ids, most points first, and skips non-YouTube links", async () => {
    const ids = await fetchHnVideoIds(NOW, fakeFetch([]));
    expect(ids).toEqual(["HNAAAAAAAAA", "HNBBBBBBBBB", "HNHIDDEN111", "HNPRIVATE11", "HNSEEDVID11"]);
  });
});

describe("discoverFromHn", () => {
  let db: ReturnType<typeof openDb>;
  let calls: string[];
  beforeEach(() => {
    db = withSeedDb();
    calls = [];
  });

  it("adds new videos from new channels with source hn and no handle", async () => {
    const r = await discoverFromHn(db, fakeFetch(calls), NOW);
    expect(r.failed).toBe(false);
    // HNAAAAAAAAA and HNBBBBBBBBB are added. HNHIDDEN111 (hidden) and HNSEEDVID11 (seed) are skipped. HNPRIVATE11 is absent from YouTube.
    expect(r.added).toBe(2);
    expect(r.skipped).toBe(2);
    const rows = db.prepare("SELECT video_id, channel_id, source, embeddable, enriched_at FROM videos ORDER BY video_id").all() as Record<string, unknown>[];
    expect(rows.map((x) => x.video_id)).toEqual(["HNAAAAAAAAA", "HNBBBBBBBBB"]);
    expect(rows.every((x) => x.source === "hn" && x.embeddable === 1 && x.enriched_at !== null)).toBe(true);
    const ch = db.prepare("SELECT handle, title FROM channels WHERE channel_id = 'UCH1'").get() as { handle: string | null; title: string };
    expect(ch.handle).toBeNull();
    expect(ch.title).toBe("Chan UCH1");
  });

  it("stores orientation at insert, since discovered videos are saved already enriched", async () => {
    await discoverFromHn(db, fakeFetch(calls), NOW);
    expect(db.prepare("SELECT video_id, vertical FROM videos ORDER BY video_id").all()).toEqual([
      { video_id: "HNAAAAAAAAA", vertical: 0 },
      { video_id: "HNBBBBBBBBB", vertical: 1 },
    ]);
  });

  it("never adds videos from seed or hidden channels", async () => {
    await discoverFromHn(db, fakeFetch(calls), NOW);
    const n = db.prepare("SELECT count(*) n FROM videos WHERE channel_id IN ('UCSEED','UCHID')").get() as { n: number };
    expect(n.n).toBe(0);
  });

  it("does not re-add a known video on a second run", async () => {
    await discoverFromHn(db, fakeFetch(calls), NOW);
    const before = (db.prepare("SELECT count(*) n FROM videos").get() as { n: number }).n;
    calls.length = 0;
    const r = await discoverFromHn(db, fakeFetch(calls), NOW);
    expect(r.added).toBe(0);
    // Only ids not yet stored are looked up, so a known video is never fetched again.
    expect((db.prepare("SELECT count(*) n FROM videos").get() as { n: number }).n).toBe(before);
    const lookedUp = calls.filter((u) => u.includes("/videos?")).flatMap((u) => new URL(u).searchParams.get("id")!.split(","));
    expect(lookedUp).not.toContain("HNAAAAAAAAA");
    expect(lookedUp).not.toContain("HNBBBBBBBBB");
  });

  it("does not add anything when a video is not embeddable", async () => {
    const f = fakeFetch(calls);
    const wrapped = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/videos?")) {
        return Response.json({
          items: [{ id: "HNAAAAAAAAA", snippet: { title: "t", channelId: "UCH1", channelTitle: "c", publishedAt: "2026-12-03T10:00:00Z" }, status: { embeddable: false } }],
        });
      }
      return f(input);
    }) as typeof fetch;
    const r = await discoverFromHn(db, wrapped, NOW);
    expect(r.added).toBe(0);
    expect(r.skipped).toBeGreaterThan(0);
  });

  it("reports failure without throwing when the search is down", async () => {
    const r = await discoverFromHn(db, fakeFetch(calls, { hnDown: true }), NOW);
    expect(r.failed).toBe(true);
    expect(r.added).toBe(0);
  });
});

describe("follow", () => {
  it("makes a discovered channel polled by ingest, and is idempotent", async () => {
    const db = withSeedDb();
    await discoverFromHn(db, fakeFetch([]), NOW);
    const before: string[] = [];
    await ingestFeeds(db, fakeFetch(before));
    expect(before.some((u) => u.includes("channel_id=UCH1"))).toBe(false);

    expect(followChannelOf(db, "HNAAAAAAAAA")).toBe(true);
    expect(followChannelOf(db, "HNAAAAAAAAA")).toBe(true);
    expect(followChannelOf(db, "nope")).toBe(false);
    const n = db.prepare("SELECT count(*) n FROM followed_channels").get() as { n: number };
    expect(n.n).toBe(1);

    const after: string[] = [];
    await ingestFeeds(db, fakeFetch(after));
    expect(after.some((u) => u.includes("channel_id=UCH1"))).toBe(true);
  });
});

describe("pipeline with discovery", () => {
  it("runs discovery when enabled and reports it in the summary", async () => {
    const db = withSeedDb();
    const scorer = { fetch: (async () => Response.json({})) as unknown as typeof fetch };
    await runPipeline(db, { fetch: fakeFetch([]), seed: [], hnDiscovery: true, scorer });
    const s = db.prepare("SELECT value FROM settings WHERE key = 'pipeline_last_summary'").get() as { value: string };
    expect(s.value).toContain("hn found=5");
    const n = db.prepare("SELECT count(*) n FROM videos WHERE source = 'hn'").get() as { n: number };
    expect(n.n).toBe(2);
  });

  it("skips discovery when disabled", async () => {
    const db = withSeedDb();
    const calls: string[] = [];
    const scorer = { fetch: (async () => Response.json({})) as unknown as typeof fetch };
    await runPipeline(db, { fetch: fakeFetch(calls), seed: [], hnDiscovery: false, scorer });
    expect(calls.some((u) => u.includes("hn.algolia.com"))).toBe(false);
    const s = db.prepare("SELECT value FROM settings WHERE key = 'pipeline_last_summary'").get() as { value: string };
    expect(s.value).toContain("hn off");
  });
});

describe("hnDiscoveryEnabled", () => {
  it("is on by default and off only when set to off", () => {
    expect(hnDiscoveryEnabled(undefined)).toBe(true);
    expect(hnDiscoveryEnabled("")).toBe(true);
    expect(hnDiscoveryEnabled("on")).toBe(true);
    expect(hnDiscoveryEnabled(" OFF ")).toBe(false);
  });
});

describe("rank cap for Hacker News finds", () => {
  const NOWD = NOW;
  const mk = (id: string, ch: string, q: number, source: string): Candidate => ({
    videoId: id, channelId: ch, durationSec: 600, publishedAt: new Date(NOWD).toISOString(), views: null,
    topicFit: 1, quality: q, clickbait: false, topics: [], channelWeight: 1, channelMedianViews: null, source,
  });

  it("keeps at most maxHn finds even when they score highest", () => {
    const cands: Candidate[] = [];
    for (let i = 0; i < 20; i++) cands.push(mk(`hn${i}`, `UCH${i}`, 1, "hn"));
    for (let i = 0; i < 20; i++) cands.push(mk(`s${i}`, `UCS${i}`, 0.5, "seed"));
    const out = rankAndMix(cands, { size: 30, perChannelCap: 3, shortsRatio: 0, now: NOWD, topicWeights: new Map(), maxHn: 6 });
    expect(out).toHaveLength(26);
    expect(out.filter((c) => c.source === "hn")).toHaveLength(6);
  });

  it("is unlimited when maxHn is not set", () => {
    const cands = Array.from({ length: 10 }, (_, i) => mk(`hn${i}`, `UCH${i}`, 1, "hn"));
    const out = rankAndMix(cands, { size: 8, perChannelCap: 3, shortsRatio: 0, now: NOWD, topicWeights: new Map() });
    expect(out).toHaveLength(8);
  });
});

describe("daily page", () => {
  it("shows at most six Hacker News finds and marks them", async () => {
    const { getFeed, HN_MAX_PER_PAGE } = await import("@/lib/feed");
    expect(HN_MAX_PER_PAGE).toBe(6);
    const NOWF = Date.parse("2026-12-04T12:00:00Z");
    const db = openDb(":memory:");
    const iv = db.prepare(
      "INSERT INTO videos (video_id, channel_id, title, published_at, duration_sec, views, embeddable, enriched_at, first_seen_at, source) VALUES (?,?,?,?,?,?,?,?,?,?)",
    );
    const is = db.prepare("INSERT INTO scores (video_id, topic_fit, quality, clickbait, topics, reason, scored_at) VALUES (?,?,?,?,?,?,?)");
    const insCh = db.prepare("INSERT INTO channels (channel_id, handle, title) VALUES (?,?,?)");
    const t = new Date(NOWF - 3600e3).toISOString();
    for (let i = 0; i < 12; i++) {
      insCh.run(`UCH${i}`, null, `Hn ${i}`);
      iv.run(`hn${String(i).padStart(2, "0")}`, `UCH${i}`, `Hn title ${i}`, t, 600, 10, 1, t, t, "hn");
      is.run(`hn${String(i).padStart(2, "0")}`, 1, 1, 0, JSON.stringify(["llm"]), "r", t);
    }
    for (let i = 0; i < 12; i++) {
      insCh.run(`UCS${i}`, `@s${i}`, `Seed ${i}`);
      iv.run(`sd${String(i).padStart(2, "0")}`, `UCS${i}`, `Seed title ${i}`, t, 600, 10, 1, t, t, "seed");
      is.run(`sd${String(i).padStart(2, "0")}`, 1, 0.5, 0, JSON.stringify(["llm"]), "r", t);
    }
    db.prepare("INSERT INTO settings (key, value) VALUES ('pipeline_completed_at', 'x')").run();
    const f = getFeed(db, NOWF);
    if (f.status !== "ready") throw new Error("not ready");
    expect(f.items.filter((i) => i.fromHn)).toHaveLength(6);
    expect(f.items.every((i) => i.channelId.length > 0)).toBe(true);
    expect(f.items.filter((i) => !i.fromHn).every((i) => i.channelId.startsWith("UCS"))).toBe(true);
  });
});
