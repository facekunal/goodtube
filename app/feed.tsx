"use client";

import { Card } from "@/components/feed/Card";
import { FeedState } from "@/components/feed/FeedState";
import { useFeed } from "@/components/feed/useFeed";

export default function FeedView() {
  const { feed, playing, play, send } = useFeed();

  if (!feed) return <FeedState kind="loading" />;
  if (feed.status === "building") return <FeedState kind="building" />;
  if (feed.status === "empty") return <FeedState kind="empty" />;
  if (feed.items.length === 0) return <FeedState kind="exhausted" />;

  return (
    <>
      {feed.items.map((it) => (
        <Card
          key={it.videoId}
          item={it}
          playing={playing === it.videoId}
          onPlay={() => play(it.videoId)}
          onAction={(kind) => send(it.videoId, kind)}
        />
      ))}
      <FeedState kind="end" />
    </>
  );
}
