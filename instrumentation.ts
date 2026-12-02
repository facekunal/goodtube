// Runs once when the Next server starts. Kicks off ingest immediately, then every ~30 minutes.
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const g = globalThis as unknown as { __goodtubeTimer?: NodeJS.Timeout };
  if (g.__goodtubeTimer) return; // survive hot reload without stacking timers
  const { getDb } = await import("./lib/db");
  const { runPipeline } = await import("./lib/pipeline");
  const run = () => {
    runPipeline(getDb()).catch((e) => console.error("[goodtube] pipeline failed:", e instanceof Error ? e.message : "unknown error"));
  };
  g.__goodtubeTimer = setInterval(run, 30 * 60 * 1000);
  g.__goodtubeTimer.unref?.();
  run();
}
