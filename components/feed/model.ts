export interface Item {
  videoId: string;
  title: string;
  channel: string;
  thumbnail: string;
  isShort: boolean;
  durationSec: number | null;
}

export type Feed = { status: "building" } | { status: "empty" } | { status: "ready"; date: string; items: Item[] };

export type FeedbackKind = "like" | "dislike" | "less_like_this" | "hide_channel";

export const fmt = (s: number | null) => (s == null ? "" : s >= 3600 ? `${Math.floor(s / 3600)}h ${Math.round((s % 3600) / 60)}m` : `${Math.round(s / 60) || 1} min`);
