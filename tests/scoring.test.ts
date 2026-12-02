import { describe, expect, it } from "vitest";
import { openDb } from "@/lib/db";
import { scoreVideos, parseScores, type Scorer } from "@/lib/scoring";

function seed() {
  const db = openDb(":memory:");
  const now = new Date().toISOString();
  db.prepare("INSERT INTO channels (channel_id, handle, title) VALUES ('UC1','@a','A'),('UC2','@b','B')").run();
  const ins = db.prepare(
    "INSERT INTO videos (video_id, channel_id, title, published_at, duration_sec, embeddable, enriched_at, first_seen_at) VALUES (?,?,?,?,?,?,?,?)",
  );
  ins.run("v1", "UC1", "Good talk", now, 600, 1, now, now);
  ins.run("v2", "UC1", "Not embeddable", now, 600, 0, now, now);
  ins.run("v3", "UC1", "Too short", now, 10, 1, now, now);
  ins.run("v4", "UC2", "Hidden channel", now, 600, 1, now, now);
  db.prepare("UPDATE channels SET hidden = 1 WHERE channel_id = 'UC2'").run();
  return db;
}

function fakeClient(calls: string[], opts: { stop?: string; bad?: boolean } = {}): Scorer {
  return {
    messages: {
      create: async (params) => {
        const prompt = String((params.messages[0] as { content: string }).content);
        calls.push(prompt);
        const ids = [...prompt.matchAll(/"id":"(\w+)"/g)].map((m) => m[1]);
        const body = opts.bad
          ? "not json"
          : JSON.stringify({
              results: ids.map((id) => ({ id, topic_fit: 0.9, quality: 1.4, clickbait: false, topics: ["llm", "bogus"], reason: "Solid." })),
            });
        return { stop_reason: opts.stop ?? "end_turn", content: [{ type: "text", text: body }] } as never;
      },
    },
  };
}

describe("scoreVideos", () => {
  it("scores only eligible videos, once", async () => {
    const db = seed();
    const calls: string[] = [];
    const r1 = await scoreVideos(db, fakeClient(calls));
    expect(r1.scored).toBe(1);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain("v1");
    for (const bad of ["v2", "v3", "v4"]) expect(calls[0]).not.toContain(`"id":"${bad}"`);
    const r2 = await scoreVideos(db, fakeClient(calls));
    expect(r2.scored).toBe(0);
    expect(calls).toHaveLength(1);
    const row = db.prepare("SELECT quality, topics FROM scores WHERE video_id='v1'").get() as { quality: number; topics: string };
    expect(row.quality).toBe(1);
    expect(JSON.parse(row.topics)).toEqual(["llm"]);
  });

  it("writes nothing for a refusal, truncation or malformed reply, so it retries", async () => {
    for (const opts of [{ stop: "refusal" }, { stop: "max_tokens" }, { bad: true }]) {
      const db = seed();
      expect((await scoreVideos(db, fakeClient([], opts))).scored).toBe(0);
      expect((db.prepare("SELECT count(*) n FROM scores").get() as { n: number }).n).toBe(0);
    }
  });

  it("ignores ids the model invented", () => {
    const msg = { stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify({ results: [{ id: "zzz", topic_fit: 1, quality: 1, clickbait: false, topics: [], reason: "x" }] }) }] };
    expect(parseScores(msg as never, new Set(["v1"]))).toEqual([]);
  });
});
