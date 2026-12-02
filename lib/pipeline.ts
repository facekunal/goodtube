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
    await syncChannels(db, deps.seed ?? loadSeed(), deps.fetch);
    await ingestFeeds(db, deps.fetch);
    await enrichVideos(db, deps.fetch);
    await scoreVideos(db, deps.scorer);
    db.prepare(
      "INSERT INTO settings (key, value) VALUES ('pipeline_completed_at', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    ).run(new Date().toISOString());
    return { skipped: false };
  } finally {
    g.__goodtubeRunning = false;
  }
}
