import { afterEach, describe, expect, it, vi } from "vitest";
import { openDb } from "@/lib/db";
import { parseAnswers, scoreVideos, scorerConfig, type ScorerOptions } from "@/lib/scoring";

afterEach(() => vi.unstubAllEnvs());

function seed(extra = 0) {
  const db = openDb(":memory:");
  const now = new Date().toISOString();
  db.prepare("INSERT INTO channels (channel_id, handle, title) VALUES ('UC1','@a','A'),('UC2','@b','B')").run();
  const ins = db.prepare(
    "INSERT INTO videos (video_id, channel_id, title, published_at, duration_sec, views, embeddable, enriched_at, first_seen_at) VALUES (?,?,?,?,?,?,?,?,?)",
  );
  ins.run("v1", "UC1", "Good talk", now, 600, 42, 1, now, now);
  ins.run("v2", "UC1", "Not embeddable", now, 600, 1, 0, now, now);
  ins.run("v3", "UC1", "Too short", now, 10, 1, 1, now, now);
  ins.run("v4", "UC2", "Hidden channel", now, 600, 1, 1, now, now);
  for (let i = 0; i < extra; i++) ins.run(`x${i}`, "UC1", `Extra ${i}`, now, 600, 1, 1, now, now);
  db.prepare("UPDATE channels SET hidden = 1 WHERE channel_id = 'UC2'").run();
  return db;
}

const answers = (over: Record<string, unknown> = {}) => ({
  topic_fit: { type: "score", score: 2.7 },
  quality: { type: "score", score: 1.5 },
  clickbait: { type: "noul", noul: 0.8 },
  topics: { type: "choice", probabilities: { llm: 0.5, programming: 0.25, systems: 0.22, security: 0.21, bogus: 0.9 } },
  ...over,
});

type Call = { url: string; headers: Record<string, string>; body: { model: string; state: Record<string, unknown>; questions: object } };

/** Fake endpoint: replies with each status in turn, then 200. */
function fake(calls: Call[], statuses: number[] = [], body: unknown = { answers: answers() }) {
  const waits: number[] = [];
  const opts: ScorerOptions = {
    fetch: (async (url: unknown, init: RequestInit) => {
      calls.push({ url: String(url), headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) });
      const status = statuses.shift() ?? 200;
      return status === 200 ? Response.json(body) : new Response("no", { status, headers: { "retry-after": "7" } });
    }) as unknown as typeof fetch,
    sleep: async (ms) => void waits.push(ms),
  };
  return { opts, waits };
}

const count = (db: ReturnType<typeof openDb>) => (db.prepare("SELECT count(*) n FROM scores").get() as { n: number }).n;

describe("scoreVideos", () => {
  it("scores only eligible videos, once, and stores normalised values", async () => {
    const db = seed();
    const calls: Call[] = [];
    const r1 = await scoreVideos(db, fake(calls).opts);
    expect(r1).toEqual({ scored: 1, candidates: 1, failed: 0 });
    expect(calls).toHaveLength(1);
    expect(calls[0].body.state).toEqual({ channel: "A", title: "Good talk", minutes: 10, views: 42 });
    expect(Object.keys(calls[0].body.questions)).toEqual(["topic_fit", "quality", "clickbait", "topics"]);
    const row = db.prepare("SELECT topic_fit, quality, clickbait, topics, reason FROM scores WHERE video_id='v1'").get() as Record<string, unknown>;
    expect(row.topic_fit).toBeCloseTo(0.9);
    expect(row.quality).toBeCloseTo(0.5);
    expect(row.clickbait).toBe(1);
    expect(JSON.parse(row.topics as string)).toEqual(["llm", "programming", "systems"]);
    expect(row.reason).toBe("");
    expect(await scoreVideos(db, fake(calls).opts)).toEqual({ scored: 0, candidates: 0, failed: 0 });
    expect(calls).toHaveLength(1);
  });

  it("sends one video per request and spaces them for the rate limit", async () => {
    const calls: Call[] = [];
    const f = fake(calls);
    expect((await scoreVideos(seed(2), f.opts)).scored).toBe(3);
    expect(calls).toHaveLength(3);
    expect(f.waits).toEqual([600, 600]);
  });

  it("waits for Retry-After on 429, then carries on", async () => {
    const calls: Call[] = [];
    const f = fake(calls, [429]);
    expect((await scoreVideos(seed(), f.opts)).scored).toBe(1);
    expect(calls).toHaveLength(2);
    expect(f.waits).toContain(7000);
  });

  it("stops after repeated failures and leaves the rest for the next run", async () => {
    const calls: Call[] = [];
    const db = seed(9);
    const r = await scoreVideos(db, fake(calls, Array(50).fill(500)).opts);
    expect(r).toEqual({ scored: 0, candidates: 10, failed: 5 });
    expect(calls).toHaveLength(5);
    expect(count(db)).toBe(0);
    expect((await scoreVideos(db, fake([]).opts)).scored).toBe(10);
  });

  it("writes nothing for a malformed reply, so it retries", async () => {
    const db = seed();
    expect((await scoreVideos(db, fake([], [], { answers: {} }).opts)).failed).toBe(1);
    expect(count(db)).toBe(0);
  });
});

describe("parseAnswers", () => {
  it("rejects missing or non-numeric answers", () => {
    expect(parseAnswers({ answers: answers({ quality: { score: "high" } }) })).toBeNull();
    expect(parseAnswers({ answers: answers({ topics: {} }) })).toBeNull();
    expect(parseAnswers(null)).toBeNull();
  });

  it("falls back to 'other' when no known topic comes back", () => {
    expect(parseAnswers({ answers: answers({ topics: { probabilities: { bogus: 1 } } }) })?.topics).toEqual(["other"]);
  });
});

describe("scorer config", () => {
  it("defaults to the keyless demo", () => {
    vi.stubEnv("SCORER_URL", "");
    vi.stubEnv("SCORER_API_KEY", "");
    expect(scorerConfig().url).toBe("https://simple-jev-demo-api.featherless.ai/v1/classifier");
    expect(scorerConfig().apiKey).toBeUndefined();
  });

  it("sends the key only as a bearer header, to the configured endpoint", async () => {
    vi.stubEnv("SCORER_URL", "https://example.test/v1/classifier");
    vi.stubEnv("SCORER_MODEL", "m1");
    vi.stubEnv("SCORER_API_KEY", "sk-test");
    const calls: Call[] = [];
    await scoreVideos(seed(), fake(calls).opts);
    expect(calls[0].url).toBe("https://example.test/v1/classifier");
    expect(calls[0].body.model).toBe("m1");
    expect(calls[0].headers.authorization).toBe("Bearer sk-test");
    expect(JSON.stringify(calls[0].body)).not.toContain("sk-test");
  });

  it("rejects an invalid URL", () => {
    vi.stubEnv("SCORER_URL", "not a url");
    expect(() => scorerConfig()).toThrow(/SCORER_URL/);
  });
});
