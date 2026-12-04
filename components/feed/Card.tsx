import { Actions } from "./Actions";
import { Player } from "./Player";
import { fmt, type FeedbackKind, type Item } from "./model";

export function Card({
  item,
  playing,
  onPlay,
  onAction,
}: {
  item: Item;
  playing: boolean;
  onPlay: () => void;
  onAction: (kind: FeedbackKind) => void;
}) {
  return (
    <article className={item.isShort ? "card short" : "card"}>
      <Player item={item} playing={playing} onPlay={onPlay} />
      <div className="body">
        <p className="title">{item.title}</p>
        <div className="meta">
          {item.channel} · {fmt(item.durationSec)}
          {item.isShort && <span className="badge">Short</span>}
        </div>
        <Actions onAction={onAction} />
      </div>
    </article>
  );
}
