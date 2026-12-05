import "server-only";

export function requireKey(name: "YOUTUBE_API_KEY"): string {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set. Copy .env.example to .env.local and fill it in.`);
  return v;
}

const DEFAULT_REFRESH_MINUTES = 30;
// Floor protects the YouTube quota. Ceiling is one day, well under setInterval's overflow (about 24.8 days).
const MIN_REFRESH_MINUTES = 5;
const MAX_REFRESH_MINUTES = 1440;

/** Hacker News discovery is on unless HN_DISCOVERY is set to "off". */
export function hnDiscoveryEnabled(raw = process.env.HN_DISCOVERY): boolean {
  return raw?.trim().toLowerCase() !== "off";
}

export function refreshMinutes(raw = process.env.RSS_REFRESH_MINUTES): number {
  if (!raw?.trim()) return DEFAULT_REFRESH_MINUTES;
  const n = Number(raw);
  if (n >= MIN_REFRESH_MINUTES && n <= MAX_REFRESH_MINUTES) return n;
  console.warn(`[goodtube] RSS_REFRESH_MINUTES must be ${MIN_REFRESH_MINUTES}-${MAX_REFRESH_MINUTES}; using ${DEFAULT_REFRESH_MINUTES}.`);
  return DEFAULT_REFRESH_MINUTES;
}
