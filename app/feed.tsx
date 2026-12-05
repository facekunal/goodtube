"use client";

import { Card } from "@/components/feed/Card";
import { ErrorBanner } from "@/components/feed/ErrorBanner";
import { FeedState } from "@/components/feed/FeedState";
import { noticeMessage, type Feed, type FeedbackKind } from "@/components/feed/model";
import { useFeed } from "@/components/feed/useFeed";

export default function FeedView() {
  const { feed, playing, play, send, load, notice, following, follow } = useFeed();

  function retry() {
    if (notice?.kind === "action") void send(notice.videoId, notice.action);
    else void load();
  }

  if (!feed) return notice?.kind === "load" ? <FeedState kind="error" onRetry={retry} /> : <FeedState kind="loading" />;

  return (
    <>
      {notice && <ErrorBanner message={noticeMessage(notice)} onRetry={retry} />}
      <FeedBody feed={feed} playing={playing} following={following} onPlay={play} onAction={send} onFollow={follow} />
    </>
  );
}

function FeedBody({
  feed,
  playing,
  following,
  onPlay,
  onAction,
  onFollow,
}: {
  feed: Feed;
  playing: string | null;
  following: Set<string>;
  onPlay: (videoId: string) => void;
  onAction: (videoId: string, kind: FeedbackKind) => void;
  onFollow: (videoId: string) => void;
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
            following={following.has(it.videoId)}
            onFollow={() => onFollow(it.videoId)}
          />
        ))}
      </div>
      <FeedState kind="end" />
    </>
  );
}
