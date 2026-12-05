import { getDb } from "@/lib/db";
import { followChannelOf } from "@/lib/follow";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  // Require JSON: a cross-site form cannot send application/json without a CORS preflight.
  if (!req.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    return Response.json({ error: "content-type must be application/json" }, { status: 415 });
  }
  const body = (await req.json().catch(() => null)) as { videoId?: unknown } | null;
  if (typeof body?.videoId !== "string") {
    return Response.json({ error: "videoId is required" }, { status: 400 });
  }
  if (!followChannelOf(getDb(), body.videoId)) {
    return Response.json({ error: "unknown video" }, { status: 404 });
  }
  return Response.json({ ok: true });
}
