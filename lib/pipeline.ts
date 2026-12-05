import "server-only";
import type { DatabaseSync } from "node:sqlite";
import { hnDiscoveryEnabled } from "./config";
import { discoverFromHn } from "./discovery";
import { enrichVideos, ingestFeeds, loadSeed, syncChannels } from "./ingest";
import { scoreVideos, type ScorerOptions } from "./scoring";
import type { Fetch } from "./youtube";

const g = globalThis as unknown as { __goodtubeRunning?: boolean };

export function isPipelineRunning(): boolean {
  return g.__goodtubeRunning === true;
}

export function hasCompletedOnce(db: DatabaseSync): boolean {
  return db.prepare("SELECT 1 FROM settings WHERE key = 'pipeline_completed_at'").get() !== undefined;
}

export interface PipelineDeps {
  fetch?: Fetch;
  scorer?: ScorerOptions;
  seed?: ReturnType<typeof loadSeed>;
  /** Hacker News discovery. Defaults to the HN_DISCOVERY setting. */
  hnDiscovery?: boolean;
}

/** ingest -> enrich -> score. Never overlaps itself (in-process lock). */
export async function runPipeline(db: DatabaseSync, deps: PipelineDeps = {}): Promise<{ skipped: boolean }> {
  if (g.__goodtubeRunning) return { skipped: true };
  g.__goodtubeRunning = true;
  try {
    const sync = await syncChannels(db, deps.seed ?? loadSeed(), deps.fetch);
    const ing = await ingestFeeds(db, deps.fetch);
    // Discovery failures are counted, never fatal: the seed feed still runs.
    const disc = (deps.hnDiscovery ?? hnDiscoveryEnabled()) ? await discoverFromHn(db, deps.fetch) : null;
    const enr = await enrichVideos(db, deps.fetch);
    // A scorer that cannot start (bad setting) must not leave the feed stuck on "building".
    let sc: Awaited<ReturnType<typeof scoreVideos>> | null = null;
    try {
      sc = await scoreVideos(db, deps.scorer);
    } catch (e) {
      console.error("[goodtube] scoring unavailable:", e instanceof Error ? e.message : "unknown error");
    }
    // Counts only. Never log URLs or raw errors: the YouTube key travels in the query string.
    const summary =
      `handles resolved=${sync.resolved} failed=${sync.failed.length}; ` +
      `videos added=${ing.added} feeds failed=${ing.failedFeeds}; ` +
      (disc ? `hn found=${disc.found} added=${disc.added} skipped=${disc.skipped} failed=${disc.failed}; ` : "hn off; ") +
      `enrich calls=${enr.calls} failed=${enr.failedBatches}; ` +
      (sc ? `scored=${sc.scored} of ${sc.candidates} failed=${sc.failed}` : "scoring unavailable");
    console.log(`[goodtube] pipeline done: ${summary}`);
    const put = db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value");
    put.run("pipeline_last_summary", summary);
    put.run("pipeline_completed_at", new Date().toISOString());
    return { skipped: false };
  } finally {
    g.__goodtubeRunning = false;
  }
}
