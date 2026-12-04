import { getDb } from "@/lib/db";

export const dynamic = "force-dynamic";

export function GET() {
  const row = getDb().prepare("SELECT count(*) AS n FROM videos").get() as { n: number };
  return Response.json({ ok: true, videos: row.n });
}
