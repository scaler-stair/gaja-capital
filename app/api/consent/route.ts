import { NextResponse } from "next/server";
import { authorize, jsonError } from "@/lib/api";
import { SESSION_COOKIE } from "@/lib/auth";
import { recordConsent } from "@/lib/consent";

/**
 * Records the signed-in user's decision on the privacy notice in force.
 * "grant" opens the dashboard; "withdraw" closes it again and signs the user out.
 */
export async function POST(req: Request) {
  const auth = await authorize(req, { allowUnconsented: true });
  if (auth.error) return auth.error;
  const body = (await req.json().catch(() => ({}))) as { action?: unknown };

  if (body.action === "grant") {
    if (!auth.user.consented) await recordConsent(auth.user, "granted");
    return NextResponse.json({ ok: true });
  }
  if (body.action === "withdraw") {
    if (auth.user.consented) await recordConsent(auth.user, "withdrawn");
    const res = NextResponse.json({ ok: true });
    res.cookies.set(SESSION_COOKIE, "", { httpOnly: true, path: "/", maxAge: 0 });
    return res;
  }
  return jsonError("Unknown action", 400);
}
