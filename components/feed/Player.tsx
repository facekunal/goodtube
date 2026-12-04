import type { Item } from "./model";

export function Player({ item, playing, onPlay }: { item: Item; playing: boolean; onPlay: () => void }) {
  if (playing) {
    return (
      <iframe
        className={`player${item.isShort ? " short" : ""}`}
        src={`https://www.youtube-nocookie.com/embed/${item.videoId}?autoplay=1&rel=0&modestbranding=1&playsinline=1`}
        title={item.title}
        allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
        allowFullScreen
        referrerPolicy="strict-origin-when-cross-origin"
      />
    );
  }
  return (
    <button className="thumb" style={{ backgroundImage: `url(${item.thumbnail})` }} onClick={onPlay} aria-label={`Play ${item.title}`}>
      <span className="play">▶</span>
    </button>
  );
}
