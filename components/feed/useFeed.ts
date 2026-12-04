import { useCallback, useEffect, useState } from "react";
import type { Feed, FeedbackKind } from "./model";

export function useFeed() {
  const [feed, setFeed] = useState<Feed | null>(null);
  const [playing, setPlaying] = useState<string | null>(null); // one iframe at a time

  const load = useCallback(async () => {
    const res = await fetch("/api/feed", { cache: "no-store" });
    setFeed(await res.json());
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (feed?.status !== "building") return;
    const t = setInterval(load, 4000);
    return () => clearInterval(t);
  }, [feed?.status, load]);

  const send = useCallback(
    async (videoId: string, kind: FeedbackKind) => {
      await fetch("/api/feedback", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ videoId, kind }) });
      if (kind !== "like") {
        setPlaying((p) => (p === videoId ? null : p));
        await load();
      }
    },
    [load],
  );

  const play = useCallback((videoId: string) => setPlaying(videoId), []);

  return { feed, playing, play, send };
}
