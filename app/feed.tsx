"use client";

import { Card } from "@/components/feed/Card";
import { ErrorBanner } from "@/components/feed/ErrorBanner";
import { FeedState } from "@/components/feed/FeedState";
import { noticeMessage, type Feed, type FeedbackKind } from "@/components/feed/model";
import { useFeed } from "@/components/feed/useFeed";

export default function FeedView() {
  const { feed, playing, play, send, load, notice } = useFeed();

  function retry() {
    if (notice?.kind === "action") void send(notice.videoId, notice.action);
    else void load();
  }

  if (!feed) return notice?.kind === "load" ? <FeedState kind="error" onRetry={retry} /> : <FeedState kind="loading" />;

  return (
    <>
      {notice && <ErrorBanner message={noticeMessage(notice)} onRetry={retry} />}
      <FeedBody feed={feed} playing={playing} onPlay={play} onAction={send} />
    </>
  );
}

function FeedBody({
  feed,
  playing,
  onPlay,
  onAction,
}: {
  feed: Feed;
  playing: string | null;
  onPlay: (videoId: string) => void;
  onAction: (videoId: string, kind: FeedbackKind) => void;
}) {
  if (feed.status === "building") return <FeedState kind="building" />;
  if (feed.status === "empty") return <FeedState kind="empty" />;
  if (feed.items.length === 0) return <FeedState kind="exhausted" />;

  return (
    <>
      <div className="feed">
        {feed.items.map((it) => (
          <Card
            key={it.videoId}
            item={it}
            playing={playing === it.videoId}
            onPlay={() => onPlay(it.videoId)}
            onAction={(kind) => onAction(it.videoId, kind)}
          />
        ))}
      </div>
      <FeedState kind="end" />
    </>
  );
}
