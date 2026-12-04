"use client";

import { useCallback, useEffect, useState } from "react";

interface Item {
  videoId: string;
  title: string;
  channel: string;
  channelId: string;
  thumbnail: string;
  isShort: boolean;
  durationSec: number | null;
  fromHn: boolean;
}
type Feed = { status: "building" } | { status: "empty" } | { status: "ready"; date: string; items: Item[] };

const fmt = (s: number | null) => (s == null ? "" : s >= 3600 ? `${Math.floor(s / 3600)}h ${Math.round((s % 3600) / 60)}m` : `${Math.round(s / 60) || 1} min`);

export default function FeedView() {
  const [feed, setFeed] = useState<Feed | null>(null);
  const [playing, setPlaying] = useState<string | null>(null); // one iframe at a time
  const [following, setFollowing] = useState<Set<string>>(new Set()); // video ids whose channel was followed this session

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

  async function send(videoId: string, kind: string) {
    await fetch("/api/feedback", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ videoId, kind }) });
    if (kind !== "like") {
      if (playing === videoId) setPlaying(null);
      await load();
    }
  }

  async function follow(videoId: string) {
    const res = await fetch("/api/follow", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ videoId }) });
    if (res.ok) setFollowing((s) => new Set(s).add(videoId));
  }

  if (!feed) return <p className="empty">Loading…</p>;
  if (feed.status === "building") return <p className="empty">Building today&apos;s picks… this takes a few minutes the first time.</p>;
  if (feed.status === "empty")
    return <p className="empty">No videos qualified yet. Check the keys in .env or .env.local and look at the server log.</p>;
  if (feed.items.length === 0) return <p className="end">Nothing left today. Come back tomorrow.</p>;

  return (
    <>
      {feed.items.map((it) => (
        <article className="card" key={it.videoId}>
          {playing === it.videoId ? (
            <iframe
              className={`player${it.isShort ? " short" : ""}`}
              src={`https://www.youtube-nocookie.com/embed/${it.videoId}?autoplay=1&rel=0&modestbranding=1&playsinline=1`}
              title={it.title}
              allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
              allowFullScreen
              referrerPolicy="strict-origin-when-cross-origin"
            />
          ) : (
            <button className="thumb" style={{ backgroundImage: `url(${it.thumbnail})` }} onClick={() => setPlaying(it.videoId)} aria-label={`Play ${it.title}`}>
              <span className="play">▶</span>
            </button>
          )}
          <div className="body">
            <p className="title">{it.title}</p>
            <div className="meta">
              {it.channel} · {fmt(it.durationSec)}
              {it.isShort && <span className="badge">Short</span>}
              {it.fromHn && <span className="badge">From Hacker News</span>}
            </div>
            <div className="actions">
              <button className="act" onClick={() => send(it.videoId, "like")}>Like</button>
              <button className="act" onClick={() => send(it.videoId, "dislike")}>Dislike</button>
              <button className="act" onClick={() => send(it.videoId, "less_like_this")}>Less like this</button>
              <button className="act" onClick={() => send(it.videoId, "hide_channel")}>Hide channel</button>
              {it.fromHn &&
                (following.has(it.videoId) ? (
                  <span className="meta">Following {it.channel}</span>
                ) : (
                  <button className="act" onClick={() => follow(it.videoId)}>Follow channel</button>
                ))}
            </div>
          </div>
        </article>
      ))}
      <p className="end">That&apos;s today&apos;s list. Come back tomorrow.</p>
    </>
  );
}
