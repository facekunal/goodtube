import type { FeedbackKind } from "./model";

const ACTIONS: { kind: FeedbackKind; label: string }[] = [
  { kind: "like", label: "Like" },
  { kind: "dislike", label: "Dislike" },
  { kind: "less_like_this", label: "Less like this" },
  { kind: "hide_channel", label: "Hide channel" },
];

export function Actions({
  onAction,
  follow,
}: {
  onAction: (kind: FeedbackKind) => void;
  /** Set only for Hacker News finds, whose channel is not followed yet. */
  follow?: { channel: string; following: boolean; onFollow: () => void };
}) {
  return (
    <div className="actions">
      {ACTIONS.map((a) => (
        <button key={a.kind} className="act" onClick={() => onAction(a.kind)}>
          {a.label}
        </button>
      ))}
      {follow &&
        (follow.following ? (
          <span className="meta">Following {follow.channel}</span>
        ) : (
          <button className="act" onClick={follow.onFollow}>
            Follow channel
          </button>
        ))}
    </div>
  );
}
