import { describe, expect, it } from "vitest";
import { fmt, followChannel, loadFeed, noticeMessage, parseFeed, sendFeedback } from "@/components/feed/model";

const item = { videoId: "abc", title: "T", channel: "C", channelId: "UC1", fromHn: false, thumbnail: "https://i.ytimg.com/vi/abc/hq.jpg", isShort: false, durationSec: 600 };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("fmt", () => {
  it("formats durations", () => {
    expect(fmt(null)).toBe("");
    expect(fmt(0)).toBe("1 min");
    expect(fmt(90)).toBe("2 min");
    expect(fmt(3700)).toBe("1h 2m");
  });
});

describe("parseFeed", () => {
  it("accepts the three feed shapes", () => {
    expect(parseFeed({ status: "building" })).toEqual({ status: "building" });
    expect(parseFeed({ status: "empty" })).toEqual({ status: "empty" });
    expect(parseFeed({ status: "ready", date: "2026-12-04", items: [item] })).toEqual({ status: "ready", date: "2026-12-04", items: [item] });
    expect(parseFeed({ status: "ready", date: "2026-12-04", items: [] })).toEqual({ status: "ready", date: "2026-12-04", items: [] });
  });

  it("accepts a missing duration", () => {
    expect(parseFeed({ status: "ready", date: "d", items: [{ ...item, durationSec: null }] })).not.toBeNull();
  });

  it("rejects anything that is not a feed", () => {
    const bad = [
      null,
      "text",
      42,
      [],
      {},
      { status: "unknown" },
      { status: "ready", items: [item] },
      { status: "ready", date: "d", items: "no" },
      { status: "ready", date: "d", items: [{ ...item, videoId: 1 }] },
      { status: "ready", date: "d", items: [{ ...item, isShort: "yes" }] },
    ];
    for (const b of bad) expect(parseFeed(b)).toBeNull();
  });
});

describe("loadFeed", () => {
  it("returns the feed for a successful response", async () => {
    expect(await loadFeed(async () => json({ status: "empty" }))).toEqual({ status: "empty" });
  });

  it("requests /api/feed without caching", async () => {
    let seen: { url: string; cache?: RequestCache } | undefined;
    await loadFeed(async (url, init) => {
      seen = { url: String(url), cache: init?.cache };
      return json({ status: "empty" });
    });
    expect(seen).toEqual({ url: "/api/feed", cache: "no-store" });
  });

  it("returns null for a non-OK response, even if the body looks like a feed", async () => {
    expect(await loadFeed(async () => json({ status: "empty" }, 500))).toBeNull();
  });

  it("returns null when the request throws", async () => {
    expect(
      await loadFeed(async () => {
        throw new TypeError("fetch failed");
      }),
    ).toBeNull();
  });

  it("returns null when a 200 body is not JSON", async () => {
    expect(await loadFeed(async () => new Response("<html>oops</html>", { status: 200 }))).toBeNull();
  });
});

describe("sendFeedback", () => {
  it("posts the choice as JSON and reports success", async () => {
    let method = "";
    let body: unknown;
    const ok = await sendFeedback("abc", "dislike", async (_url, init) => {
      method = init?.method ?? "";
      body = JSON.parse(String(init?.body));
      return json({ ok: true });
    });
    expect(ok).toBe(true);
    expect(method).toBe("POST");
    expect(body).toEqual({ videoId: "abc", kind: "dislike" });
  });

  it("reports failure when the server refuses it", async () => {
    expect(await sendFeedback("nope", "like", async () => json({ error: "unknown video" }, 404))).toBe(false);
    expect(await sendFeedback("abc", "like", async () => new Response("boom", { status: 500 }))).toBe(false);
  });

  it("reports failure when the request throws", async () => {
    expect(
      await sendFeedback("abc", "like", async () => {
        throw new TypeError("fetch failed");
      }),
    ).toBe(false);
  });
});

describe("followChannel", () => {
  it("posts the video id as JSON to /api/follow", async () => {
    let seen: { url: string; method?: string; body: unknown } | undefined;
    const ok = await followChannel("abc", async (url, init) => {
      seen = { url: String(url), method: init?.method, body: JSON.parse(String(init?.body)) };
      return json({ ok: true });
    });
    expect(ok).toBe(true);
    expect(seen).toEqual({ url: "/api/follow", method: "POST", body: { videoId: "abc" } });
  });

  it("reports failure when refused or when the request throws", async () => {
    expect(await followChannel("nope", async () => json({ error: "unknown video" }, 404))).toBe(false);
    expect(
      await followChannel("abc", async () => {
        throw new TypeError("fetch failed");
      }),
    ).toBe(false);
  });
});

describe("noticeMessage", () => {
  it("names what failed, and says nothing changed for a failed choice", () => {
    expect(noticeMessage({ kind: "load" })).toContain("today's picks");
    expect(noticeMessage({ kind: "action", videoId: "abc", action: "hide_channel" })).toContain("list is unchanged");
  });
});
