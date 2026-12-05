import { useCallback, useEffect, useState } from "react";
import { followChannel, loadFeed, sendFeedback, type Feed, type FeedbackKind, type Notice } from "./model";

export function useFeed() {
  const [feed, setFeed] = useState<Feed | null>(null);
  const [playing, setPlaying] = useState<string | null>(null); // one iframe at a time
  const [notice, setNotice] = useState<Notice | null>(null);

  const [following, setFollowing] = useState<Set<string>>(new Set()); // video ids whose channel was followed this session

  const load = useCallback(async () => {
    const next = await loadFeed();
    if (next) {
      setFeed(next);
      setNotice((n) => (n?.kind === "load" ? null : n));
    } else {
      setNotice({ kind: "load" });
    }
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
      const saved = await sendFeedback(videoId, kind);
      if (!saved) {
        // The list and the player are only changed after the server confirms, so there is nothing to undo here.
        setNotice({ kind: "action", videoId, action: kind });
        return;
      }
      setNotice((n) => (n?.kind === "action" ? null : n));
      if (kind !== "like") {
        setPlaying((p) => (p === videoId ? null : p));
        await load();
      }
    },
    [load],
  );

  const play = useCallback((videoId: string) => setPlaying(videoId), []);

  const follow = useCallback(async (videoId: string) => {
    if (await followChannel(videoId)) setFollowing((s) => new Set(s).add(videoId));
  }, []);

  return { feed, playing, play, send, load, notice, following, follow };
}
