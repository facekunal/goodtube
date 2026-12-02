import { getDb } from "@/lib/db";
import { getShortsRatio, setShortsRatio } from "@/lib/feed";

export const dynamic = "force-dynamic";

export function GET() {
  return Response.json({ shortsRatio: getShortsRatio(getDb()) });
}

export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as { shortsRatio?: unknown } | null;
  if (typeof body?.shortsRatio !== "number" || !Number.isFinite(body.shortsRatio)) {
    return Response.json({ error: "shortsRatio must be a number between 0 and 1" }, { status: 400 });
  }
  setShortsRatio(getDb(), body.shortsRatio);
  return Response.json({ ok: true });
}
