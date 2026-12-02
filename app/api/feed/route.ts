import { getDb } from "@/lib/db";
import { getFeed } from "@/lib/feed";

export const dynamic = "force-dynamic";

export function GET() {
  return Response.json(getFeed(getDb()));
}
