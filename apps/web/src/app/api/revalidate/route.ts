import { loadEnv } from "@nahj/db";
import { revalidatePath, revalidateTag } from "next/cache";

import { authorised, DATA_TAG } from "@/lib/revalidate";

/**
 * Called by `nahj` after every import that writes, so an import shows at once
 * rather than within the hour. Nothing is rebuilt here: every held page and
 * cached read is marked stale, and each is rebuilt on its next visit.
 */
export async function POST(request: Request): Promise<Response> {
  loadEnv();
  if (!authorised(request.headers.get("authorization"), process.env["REVALIDATE_SECRET"])) {
    return new Response(null, { status: 401 });
  }
  revalidateTag(DATA_TAG);
  revalidatePath("/", "layout");
  return Response.json({ revalidated: true });
}
