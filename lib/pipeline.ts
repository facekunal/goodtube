import "server-only";
import type { DatabaseSync } from "node:sqlite";
import { enrichVideos, ingestFeeds, loadSeed, syncChannels } from "./ingest";
import { scoreVideos, type Scorer } from "./scoring";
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
  scorer?: Scorer;
  seed?: ReturnType<typeof loadSeed>;
}

/** ingest -> enrich -> score. Never overlaps itself (in-process lock). */
export async function runPipeline(db: DatabaseSync, deps: PipelineDeps = {}): Promise<{ skipped: boolean }> {
  if (g.__goodtubeRunning) return { skipped: true };
  g.__goodtubeRunning = true;
  try {
    const sync = await syncChannels(db, deps.seed ?? loadSeed(), deps.fetch);
    const ing = await ingestFeeds(db, deps.fetch);
    const enr = await enrichVideos(db, deps.fetch);
    const sc = await scoreVideos(db, deps.scorer);
    // Counts only. Never log URLs or raw errors: the YouTube key travels in the query string.
    const summary =
      `handles resolved=${sync.resolved} failed=${sync.failed.length}; ` +
      `videos added=${ing.added} feeds failed=${ing.failedFeeds}; ` +
      `enrich calls=${enr.calls} failed=${enr.failedBatches}; ` +
      `scored=${sc.scored} batches=${sc.batches} failed=${sc.failedBatches}`;
    console.log(`[goodtube] pipeline done: ${summary}`);
    const put = db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value");
    put.run("pipeline_last_summary", summary);
    put.run("pipeline_completed_at", new Date().toISOString());
    return { skipped: false };
  } finally {
    g.__goodtubeRunning = false;
  }
}
