import { Actions } from "./Actions";
import { Player } from "./Player";
import { fmt, type FeedbackKind, type Item } from "./model";

export function Card({
  item,
  playing,
  onPlay,
  onAction,
  following,
  onFollow,
}: {
  item: Item;
  playing: boolean;
  onPlay: () => void;
  onAction: (kind: FeedbackKind) => void;
  following: boolean;
  onFollow: () => void;
}) {
  return (
    <article className={item.isShort ? "card short" : "card"}>
      <Player item={item} playing={playing} onPlay={onPlay} />
      <div className="body">
        <p className="title">{item.title}</p>
        <div className="meta">
          {item.channel} · {fmt(item.durationSec)}
          {item.isShort && <span className="badge">Short</span>}
          {item.fromHn && <span className="badge">From Hacker News</span>}
        </div>
        <Actions onAction={onAction} follow={item.fromHn ? { channel: item.channel, following, onFollow } : undefined} />
      </div>
    </article>
  );
}
