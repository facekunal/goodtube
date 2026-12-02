import "server-only";

export function requireKey(name: "YOUTUBE_API_KEY" | "ANTHROPIC_API_KEY"): string {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set. Copy .env.example to .env.local and fill it in.`);
  return v;
}
