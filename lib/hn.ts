import "server-only";
import type { Fetch } from "./youtube";

// Algolia index behind Hacker News search. Public, keyless, one request per run.
const API = "https://hn.algolia.com/api/v1/search";
export const HN_LOOKBACK_DAYS = 7;
export const HN_MAX_STORIES = 50;

interface HnHit {
  url?: string | null;
  points?: number | null;
}

/** Video ID from a watch, m.youtube/www.youtube watch, Shorts or youtu.be URL. Anything else is null. */
export function youtubeIdFromUrl(url: string): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  const host = u.hostname.replace(/^(www|m)\./, "");
  let id: string | null = null;
  if (host === "youtube.com") {
    if (u.pathname === "/watch") id = u.searchParams.get("v");
    else id = /^\/shorts\/([^/]+)/.exec(u.pathname)?.[1] ?? null;
  } else if (host === "youtu.be") {
    id = u.pathname.slice(1).split("/")[0] || null;
  }
  return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
}

/**
 * YouTube-linked Hacker News stories from the last week, most points first, as unique video IDs.
 * Only the URL attribute is searched. youtu.be links are not matched by this search (checked), so they are missed.
 */
export async function fetchHnVideoIds(now = Date.now(), f: Fetch = fetch): Promise<string[]> {
  const since = Math.floor(now / 1000) - HN_LOOKBACK_DAYS * 86400;
  const params = new URLSearchParams({
    query: "youtube",
    tags: "story",
    restrictSearchableAttributes: "url",
    numericFilters: `created_at_i>${since}`,
    hitsPerPage: String(HN_MAX_STORIES),
  });
  const res = await f(`${API}?${params}`);
  if (!res.ok) throw new Error(`hn search failed: HTTP ${res.status}`);
  const json = (await res.json()) as { hits?: HnHit[] };
  const hits = Array.isArray(json.hits) ? [...json.hits].sort((a, b) => (b.points ?? 0) - (a.points ?? 0)) : [];
  const ids: string[] = [];
  for (const h of hits) {
    const id = h.url ? youtubeIdFromUrl(h.url) : null;
    if (id && !ids.includes(id)) ids.push(id);
  }
  return ids;
}
