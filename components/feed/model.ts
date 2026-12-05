export interface Item {
  videoId: string;
  title: string;
  channel: string;
  channelId: string;
  thumbnail: string;
  isShort: boolean;
  durationSec: number | null;
  fromHn: boolean;
}

export type Feed = { status: "building" } | { status: "empty" } | { status: "ready"; date: string; items: Item[] };

export type FeedbackKind = "like" | "dislike" | "less_like_this" | "hide_channel";

/** The last request that failed. Drives the banner, or the full-page error when there is no feed yet. */
export type Notice = { kind: "load" } | { kind: "action"; videoId: string; action: FeedbackKind };

export const fmt = (s: number | null) => (s == null ? "" : s >= 3600 ? `${Math.floor(s / 3600)}h ${Math.round((s % 3600) / 60)}m` : `${Math.round(s / 60) || 1} min`);

export function noticeMessage(n: Notice): string {
  return n.kind === "load" ? "Couldn't load today's picks." : "Couldn't save your choice. The list is unchanged.";
}

function isItem(x: unknown): x is Item {
  if (typeof x !== "object" || x === null) return false;
  const i = x as Record<string, unknown>;
  return (
    typeof i.videoId === "string" &&
    typeof i.title === "string" &&
    typeof i.channel === "string" &&
    typeof i.channelId === "string" &&
    typeof i.thumbnail === "string" &&
    typeof i.isShort === "boolean" &&
    typeof i.fromHn === "boolean" &&
    (i.durationSec === null || typeof i.durationSec === "number")
  );
}

/** Returns the feed, or null when the body is not a feed response. */
export function parseFeed(data: unknown): Feed | null {
  if (typeof data !== "object" || data === null) return null;
  const d = data as Record<string, unknown>;
  if (d.status === "building") return { status: "building" };
  if (d.status === "empty") return { status: "empty" };
  if (d.status === "ready" && typeof d.date === "string" && Array.isArray(d.items) && d.items.every(isItem)) {
    return { status: "ready", date: d.date, items: d.items as Item[] };
  }
  return null;
}

/** Loads the feed. Resolves to null when the request fails, returns a non-OK status, or the body is not a feed. */
export async function loadFeed(fetchFn: typeof fetch = fetch): Promise<Feed | null> {
  try {
    const res = await fetchFn("/api/feed", { cache: "no-store" });
    if (!res.ok) return null;
    return parseFeed(await res.json());
  } catch {
    return null;
  }
}

/** Sends one feedback choice. Resolves to false when the request fails or the server refuses it. */
export async function sendFeedback(videoId: string, kind: FeedbackKind, fetchFn: typeof fetch = fetch): Promise<boolean> {
  try {
    const res = await fetchFn("/api/feedback", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ videoId, kind }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/** Follows the channel of one video. Resolves to false when the request fails or the server refuses it. */
export async function followChannel(videoId: string, fetchFn: typeof fetch = fetch): Promise<boolean> {
  try {
    const res = await fetchFn("/api/follow", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ videoId }),
    });
    return res.ok;
  } catch {
    return false;
  }
}
