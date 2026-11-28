import { NextResponse } from "next/server";
import { getSql } from "@/lib/db";
import { aiConfigured } from "@/lib/ai/client";

/**
 * For uptime monitors: is the database reachable and is the AI key set. Reveals no data.
 * `version` is the commit the running image was built from (the repository is public), so CI
 * can confirm that a release is live.
 */
export async function GET() {
  let database = false;
  try {
    await getSql()`SELECT 1`;
    database = true;
  } catch {
    database = false;
  }
  const ai = aiConfigured();
  return NextResponse.json(
    { ok: database && ai, database, ai, version: process.env.APP_VERSION ?? null },
    { status: database ? 200 : 503, headers: { "Cache-Control": "no-store" } }
  );
}
