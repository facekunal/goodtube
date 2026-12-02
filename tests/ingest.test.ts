import { beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import { openDb } from "@/lib/db";
import { enrichVideos, ingestFeeds, syncChannels } from "@/lib/ingest";
import { parseDuration } from "@/lib/youtube";
import { isShort } from "@/lib/shorts";

process.env.YOUTUBE_API_KEY = "test-key";
const feedXml = fs.readFileSync(new URL("./fixtures/feed.xml", import.meta.url), "utf8");

function fakeFetch(calls: string[]): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    if (url.includes("forHandle=%40Good")) {
      return Response.json({ items: [{ id: "UCgood", snippet: { title: "Good" } }] });
    }
    if (url.includes("/channels?")) return Response.json({ items: [] });
    if (url.includes("feeds/videos.xml")) return new Response(feedXml);
    if (url.includes("/videos?")) {
      // BBBBBBBBBBB is absent: private/deleted.
      return Response.json({
        items: [
          {
            id: "AAAAAAAAAAA",
            contentDetails: { duration: "PT12M5S" },
            statistics: { viewCount: "100", likeCount: "5" },
            status: { embeddable: true },
          },
        ],
      });
    }
    return new Response("nope", { status: 404 });
  }) as typeof fetch;
}

describe("pipeline", () => {
  let db: ReturnType<typeof openDb>;
  let calls: string[];
  beforeEach(() => {
    db = openDb(":memory:");
    calls = [];
  });

  it("resolves handles, skipping unresolvable ones", async () => {
    const r = await syncChannels(db, [{ handle: "@Good" }, { handle: "@Missing" }], fakeFetch(calls));
    expect(r).toEqual({ resolved: 1, failed: ["@Missing"] });
    // second sync does not re-resolve the known handle
    calls.length = 0;
    await syncChannels(db, [{ handle: "@Good" }], fakeFetch(calls));
    expect(calls).toHaveLength(0);
  });

  it("ingest twice creates no duplicates", async () => {
    await syncChannels(db, [{ handle: "@Good" }], fakeFetch(calls));
    expect((await ingestFeeds(db, fakeFetch(calls))).added).toBe(2);
    expect((await ingestFeeds(db, fakeFetch(calls))).added).toBe(0);
    const n = db.prepare("SELECT count(*) n FROM videos").get() as { n: number };
    expect(n.n).toBe(2);
  });

  it("enrich fails closed for videos missing from the API", async () => {
    await syncChannels(db, [{ handle: "@Good" }], fakeFetch(calls));
    await ingestFeeds(db, fakeFetch(calls));
    await enrichVideos(db, fakeFetch(calls));
    const rows = db.prepare("SELECT video_id, embeddable, duration_sec FROM videos ORDER BY video_id").all();
    expect(rows).toEqual([
      { video_id: "AAAAAAAAAAA", embeddable: 1, duration_sec: 725 },
      { video_id: "BBBBBBBBBBB", embeddable: 0, duration_sec: null },
    ]);
    expect(calls.filter((u) => u.includes("/videos?"))).toHaveLength(1);
  });

  it("never calls search.list", () => {
    for (const f of ["youtube.ts", "ingest.ts"]) {
      expect(fs.readFileSync(new URL(`../lib/${f}`, import.meta.url), "utf8")).not.toMatch(/\/search\b/);
    }
  });
});

describe("helpers", () => {
  it("parses ISO durations", () => {
    expect(parseDuration("PT1H2M3S")).toBe(3723);
    expect(parseDuration("PT45S")).toBe(45);
    expect(parseDuration("P0D")).toBe(0);
  });
  it("detects shorts by duration", () => {
    expect(isShort({ durationSec: 59 })).toBe(true);
    expect(isShort({ durationSec: 180 })).toBe(true);
    expect(isShort({ durationSec: 181 })).toBe(false);
    expect(isShort({ durationSec: null })).toBe(false);
  });
});
