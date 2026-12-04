type StateKind = "loading" | "building" | "empty" | "exhausted" | "end";

const STATES: Record<StateKind, { className: string; text: string }> = {
  loading: { className: "empty", text: "Loading…" },
  building: { className: "empty", text: "Building today's picks… this takes a few minutes the first time." },
  empty: { className: "empty", text: "No videos qualified yet. Check the keys in .env or .env.local and look at the server log." },
  exhausted: { className: "end", text: "Nothing left today. Come back tomorrow." },
  end: { className: "end", text: "That's today's list. Come back tomorrow." },
};

export function FeedState({ kind }: { kind: StateKind }) {
  const s = STATES[kind];
  return <p className={s.className}>{s.text}</p>;
}
