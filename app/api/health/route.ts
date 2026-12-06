import { NextResponse } from "next/server";
import { getSql } from "@/lib/db";
import { aiConfigured } from "@/lib/ai/client";

/** Loopback addresses, as Node reports them for IPv4, IPv6 and IPv4-mapped IPv6. */
const LOOPBACK = /^(127\.\d+\.\d+\.\d+|::1|::ffff:127\.\d+\.\d+\.\d+)$/;

/**
 * True for a request made from inside the server (the container health check, "gaja status").
 * Every outside request passes through Caddy, which sets X-Forwarded-For to the caller's real
 * address; for a direct request Next.js fills it from the socket, which is then a loopback address.
 */
function fromInsideServer(req: Request): boolean {
  const caller = req.headers.get("x-forwarded-for")?.split(",").pop()?.trim() ?? "";
  return LOOPBACK.test(caller);
}

/**
 * For uptime monitors: HTTP 200 with { ok: true } while the database answers, 503 otherwise.
 * Nothing else is public. From inside the server the answer also says whether the AI key is set
 * and which commit is running. The release pipeline reads the running commit from Parameter Store
 * instead (deploy/server/gaja, record_version), so it never needs to be published here.
 */
export async function GET(req: Request) {
  let database = false;
  try {
    await getSql()`SELECT 1`;
    database = true;
  } catch {
    database = false;
  }
  const body = fromInsideServer(req)
    ? { ok: database, database, ai: aiConfigured(), version: process.env.APP_VERSION ?? null }
    : { ok: database };
  return NextResponse.json(body, { status: database ? 200 : 503, headers: { "Cache-Control": "no-store" } });
}
