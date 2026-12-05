import type { FeedbackKind } from "./model";

const ACTIONS: { kind: FeedbackKind; label: string }[] = [
  { kind: "like", label: "Like" },
  { kind: "dislike", label: "Dislike" },
  { kind: "less_like_this", label: "Less like this" },
  { kind: "hide_channel", label: "Hide channel" },
];

export function Actions({ onAction }: { onAction: (kind: FeedbackKind) => void }) {
  return (
    <div className="actions">
      {ACTIONS.map((a) => (
        <button key={a.kind} className="act" onClick={() => onAction(a.kind)}>
          {a.label}
        </button>
      ))}
    </div>
  );
}
