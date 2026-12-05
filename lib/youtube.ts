import "server-only";
import { XMLParser } from "fast-xml-parser";
import { requireKey } from "./config";

export type Fetch = typeof fetch;
const API = "https://www.googleapis.com/youtube/v3";

export interface FeedEntry {
  videoId: string;
  title: string;
  publishedAt: string;
}

export interface VideoDetails {
  videoId: string;
  views: number | null;
  likes: number | null;
  durationSec: number | null;
  embeddable: boolean;
  // Snippet fields, used by discovery to place a video under its channel. Absent when YouTube omits them.
  title?: string;
  channelId?: string;
  channelTitle?: string;
  publishedAt?: string;
  /** Height >= width, from the player size. Null when YouTube reports no size. */
  vertical: boolean | null;
}

/** Resolve @handle -> channel (1 quota unit). Returns null if not found. */
export async function resolveHandle(
  handle: string,
  f: Fetch = fetch,
): Promise<{ channelId: string; title: string } | null> {
  const url = `${API}/channels?part=snippet&forHandle=${encodeURIComponent(handle)}&key=${requireKey("YOUTUBE_API_KEY")}`;
  const res = await f(url);
  if (!res.ok) throw new Error(`channels.list failed: HTTP ${res.status}`);
  const json = (await res.json()) as { items?: { id: string; snippet?: { title?: string } }[] };
  const item = json.items?.[0];
  return item ? { channelId: item.id, title: item.snippet?.title ?? handle } : null;
}

const xml = new XMLParser({ ignoreAttributes: true });

export function parseFeed(body: string): FeedEntry[] {
  const doc = xml.parse(body) as { feed?: { entry?: unknown } };
  const raw = doc.feed?.entry;
  const entries = (Array.isArray(raw) ? raw : raw ? [raw] : []) as Record<string, string>[];
  return entries
    .filter((e) => e["yt:videoId"] && e.title && e.published)
    .map((e) => ({ videoId: String(e["yt:videoId"]), title: String(e.title), publishedAt: String(e.published) }));
}

/** Channel RSS feed: free, no quota. */
export async function fetchFeed(channelId: string, f: Fetch = fetch): Promise<FeedEntry[]> {
  const res = await f(`https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(channelId)}`);
  if (!res.ok) throw new Error(`RSS ${channelId}: HTTP ${res.status}`);
  return parseFeed(await res.text());
}

export function parseDuration(iso: string): number {
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(iso);
  if (!m) return 0;
  const [, d, h, mi, s] = m.map((x) => (x ? Number(x) : 0));
  return d * 86400 + h * 3600 + mi * 60 + s;
}

/** videos.list: 1 unit per call, up to 50 ids. Missing ids (private/deleted) are simply absent. */
export async function fetchVideoDetails(ids: string[], f: Fetch = fetch): Promise<VideoDetails[]> {
  if (ids.length === 0) return [];
  if (ids.length > 50) throw new Error("videos.list accepts at most 50 ids");
  // snippet and player are part of the same 1-unit call, so they add no quota cost.
  const url = `${API}/videos?part=contentDetails,statistics,status,snippet,player&maxHeight=1000&id=${ids.join(",")}&key=${requireKey("YOUTUBE_API_KEY")}`;
  const res = await f(url);
  if (!res.ok) throw new Error(`videos.list failed: HTTP ${res.status}`);
  const json = (await res.json()) as {
    items?: {
      id: string;
      snippet?: { title?: string; channelId?: string; channelTitle?: string; publishedAt?: string };
      contentDetails?: { duration?: string };
      statistics?: { viewCount?: string; likeCount?: string };
      status?: { embeddable?: boolean };
      player?: { embedWidth?: string; embedHeight?: string };
    }[];
  };
  return (json.items ?? []).map((it) => ({
    videoId: it.id,
    views: it.statistics?.viewCount != null ? Number(it.statistics.viewCount) : null,
    likes: it.statistics?.likeCount != null ? Number(it.statistics.likeCount) : null,
    durationSec: it.contentDetails?.duration ? parseDuration(it.contentDetails.duration) : null,
    embeddable: it.status?.embeddable === true,
    title: it.snippet?.title,
    channelId: it.snippet?.channelId,
    channelTitle: it.snippet?.channelTitle,
    publishedAt: it.snippet?.publishedAt,
    vertical: isVertical(it.player),
  }));
}

function isVertical(player?: { embedWidth?: string; embedHeight?: string }): boolean | null {
  const w = Number(player?.embedWidth);
  const h = Number(player?.embedHeight);
  return w > 0 && h > 0 ? h >= w : null;
}
