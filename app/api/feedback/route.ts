import { getDb } from "@/lib/db";
import { applyFeedback, FEEDBACK_KINDS, type FeedbackKind } from "@/lib/feedback";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  // Require JSON: a cross-site form cannot send application/json without a CORS preflight.
  if (!req.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    return Response.json({ error: "content-type must be application/json" }, { status: 415 });
  }
  const body = (await req.json().catch(() => null)) as { videoId?: unknown; kind?: unknown } | null;
  const videoId = body?.videoId;
  const kind = body?.kind;
  if (typeof videoId !== "string" || typeof kind !== "string" || !FEEDBACK_KINDS.includes(kind as FeedbackKind)) {
    return Response.json({ error: "videoId and a valid kind are required" }, { status: 400 });
  }
  if (!applyFeedback(getDb(), videoId, kind as FeedbackKind)) {
    return Response.json({ error: "unknown video" }, { status: 404 });
  }
  return Response.json({ ok: true });
}
