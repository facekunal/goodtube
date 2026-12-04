import "server-only";
import type { DatabaseSync } from "node:sqlite";
import { TOPICS } from "./topics";
import type { Fetch } from "./youtube";

/** Simple Jev classifier (https://featherless.ai/simple-jev/docs.html). The public demo needs no key. */
const DEFAULT_URL = "https://simple-jev-demo-api.featherless.ai/v1/classifier";
const DEFAULT_MODEL = "featherless-ai/Qwen3.6-35B-A3B-classifier";

const RECENT_DAYS = 14;
const MAX_PER_RUN = 200;
export const MIN_DURATION_SEC = 20;
const GAP_MS = 600; // the demo allows 2 requests per second
const TIMEOUT_MS = 30_000; // a hung request would otherwise hold the pipeline lock
const MAX_ATTEMPTS = 3;
const MAX_RETRY_AFTER_SEC = 60;
const MAX_CONSECUTIVE_FAILURES = 5;
const CLICKBAIT_THRESHOLD = 0.5;
const EXTRA_TOPIC_THRESHOLD = 0.2;

const QUESTIONS = {
  topic_fit: {
    type: "score",
    instructions: "How squarely is this video about AI, machine learning, software engineering, computer science, security or hardware?",
    criteria: [
      "Not about technology at all.",
      "Mentions technology but is mainly about something else, such as lifestyle, business or entertainment.",
      "About consumer technology or the tech industry in general.",
      "Squarely about AI, machine learning, software engineering, computer science, security or hardware.",
    ],
  },
  quality: {
    type: "score",
    instructions: "Judging from this metadata, how much substance and craft is the video likely to have?",
    criteria: [
      "Filler: reaction content, recycled news, hype or promotion with little information.",
      "News round-up or surface-level commentary.",
      "Useful explanation, tutorial, review or demonstration with concrete content.",
      "In-depth original explanation, research, build or expert interview.",
    ],
  },
  clickbait: {
    type: "noul",
    instructions: "Does the title use exaggerated or manipulative framing, such as shock words, fake urgency, 'you won't believe', or empty superlatives?",
  },
  topics: {
    type: "choice",
    instructions: "Which topic best describes this video?",
    criteria: Object.fromEntries(TOPICS.map((t) => [t, null])),
  },
};

export interface ScorerOptions {
  fetch?: Fetch;
  sleep?: (ms: number) => Promise<void>;
}

export function scorerConfig(): { url: string; model: string; apiKey?: string } {
  const url = process.env.SCORER_URL || DEFAULT_URL;
  if (!URL.canParse(url)) throw new Error("SCORER_URL is not a valid URL. Fix it, or leave it empty to use the demo.");
  return { url, model: process.env.SCORER_MODEL || DEFAULT_MODEL, apiKey: process.env.SCORER_API_KEY || undefined };
}

interface Candidate {
  video_id: string;
  title: string;
  duration_sec: number;
  views: number | null;
  channel_title: string | null;
}

export interface Score {
  topic_fit: number;
  quality: number;
  clickbait: boolean;
  topics: string[];
}

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));

/** Validate one response. Anything malformed returns null so that video is retried next run. */
export function parseAnswers(body: unknown): Score | null {
  const a = (body as { answers?: Record<string, Record<string, unknown>> } | null)?.answers;
  const fit = a?.topic_fit?.score;
  const quality = a?.quality?.score;
  const bait = a?.clickbait?.noul;
  const probs = a?.topics?.probabilities;
  if (!Number.isFinite(fit) || !Number.isFinite(quality) || !Number.isFinite(bait)) return null;
  if (typeof probs !== "object" || probs === null) return null;
  const ranked = (Object.entries(probs) as [string, number][])
    .filter(([t]) => (TOPICS as readonly string[]).includes(t))
    .sort((x, y) => y[1] - x[1]);
  const topics = ranked.filter(([, p], i) => i === 0 || p >= EXTRA_TOPIC_THRESHOLD).slice(0, 3).map(([t]) => t);
  // A "score" answer is the expected level index, so divide by the top index to get 0..1.
  return {
    topic_fit: clamp01((fit as number) / (QUESTIONS.topic_fit.criteria.length - 1)),
    quality: clamp01((quality as number) / (QUESTIONS.quality.criteria.length - 1)),
    clickbait: (bait as number) >= CLICKBAIT_THRESHOLD,
    topics: topics.length ? topics : ["other"],
  };
}

class RateLimited extends Error {}

async function classify(
  v: Candidate,
  config: ReturnType<typeof scorerConfig>,
  f: Fetch,
  sleep: (ms: number) => Promise<void>,
): Promise<Score | null> {
  // Titles and channel names are untrusted, but the classifier can only answer the fixed questions.
  const state = { channel: v.channel_title, title: v.title, minutes: Math.round(v.duration_sec / 6) / 10, views: v.views };
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (config.apiKey) headers.authorization = `Bearer ${config.apiKey}`;
  for (let attempt = 1; ; attempt++) {
    const res = await f(config.url, {
      method: "POST",
      headers,
      body: JSON.stringify({ model: config.model, state, questions: QUESTIONS }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.status === 429) {
      if (attempt >= MAX_ATTEMPTS) throw new RateLimited();
      await sleep(Math.min(Number(res.headers.get("retry-after")) || 2, MAX_RETRY_AFTER_SEC) * 1000);
      continue;
    }
    if (!res.ok) throw new Error(`scorer: HTTP ${res.status}`);
    return parseAnswers(await res.json());
  }
}

/** Score recent, embeddable, unscored videos. Each video is scored at most once (row exists => skipped). */
export async function scoreVideos(
  db: DatabaseSync,
  opts: ScorerOptions = {},
): Promise<{ scored: number; candidates: number; failed: number }> {
  const config = scorerConfig();
  const f = opts.fetch ?? fetch;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const since = new Date(Date.now() - RECENT_DAYS * 86400e3).toISOString();
  const candidates = db
    .prepare(
      `SELECT v.video_id, v.title, v.duration_sec, v.views, c.title AS channel_title
       FROM videos v
       JOIN channels c ON c.channel_id = v.channel_id
       LEFT JOIN scores s ON s.video_id = v.video_id
       WHERE s.video_id IS NULL AND v.embeddable = 1 AND v.duration_sec >= ?
         AND c.hidden = 0 AND v.published_at > ?
       ORDER BY v.published_at DESC LIMIT ?`,
    )
    .all(MIN_DURATION_SEC, since, MAX_PER_RUN) as unknown as Candidate[];

  // `reason` stays empty: a classifier writes no text. The column is NOT NULL, so no schema change.
  const insert = db.prepare(
    `INSERT INTO scores (video_id, topic_fit, quality, clickbait, topics, reason, scored_at)
     VALUES (?, ?, ?, ?, ?, '', ?) ON CONFLICT(video_id) DO NOTHING`,
  );
  let scored = 0;
  let failed = 0;
  let inARow = 0;
  for (const [i, v] of candidates.entries()) {
    if (i > 0) await sleep(GAP_MS);
    try {
      const s = await classify(v, config, f, sleep);
      if (!s) throw new Error("scorer: malformed reply");
      scored += Number(
        insert.run(v.video_id, s.topic_fit, s.quality, s.clickbait ? 1 : 0, JSON.stringify(s.topics), new Date().toISOString()).changes,
      );
      inARow = 0;
    } catch (e) {
      failed++; // left unscored, so it is retried next run
      inARow++;
      // Status or error type only: never log the key.
      if (inARow === 1) console.error("[goodtube] scoring failed:", e instanceof RateLimited ? "rate limited" : e instanceof Error ? e.name + ": " + e.message : "unknown error");
      if (e instanceof RateLimited || inARow >= MAX_CONSECUTIVE_FAILURES) break; // service is down or throttling us
    }
  }
  return { scored, candidates: candidates.length, failed };
}
