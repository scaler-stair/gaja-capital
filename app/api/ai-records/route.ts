import { NextResponse } from "next/server";
import { getSql } from "@/lib/db";
import { authorize, jsonError } from "@/lib/api";
import { logActivity } from "@/lib/activity";
import { aiRecordStats, clearAiText, purgeExpiredAiText } from "@/lib/ai-records";

/** What AI question and answer text is stored, per user. Super admins only. */
export async function GET(req: Request) {
  const auth = await authorize(req, { superAdmin: true });
  if (auth.error) return auth.error;
  await purgeExpiredAiText();
  return NextResponse.json(await aiRecordStats());
}

/**
 * Clears stored question and answer text now. Body: { scope: "all" } for everyone,
 * { scope: <user id> } for one person, or { scope: null } for removed accounts.
 * The rows stay with their dates and token counts; the text cannot be recovered.
 */
export async function DELETE(req: Request) {
  const auth = await authorize(req, { superAdmin: true });
  if (auth.error) return auth.error;
  const body = (await req.json().catch(() => ({}))) as { scope?: unknown };
  const scope = body.scope === "all" || body.scope === null ? body.scope : Number.isInteger(body.scope) ? (body.scope as number) : undefined;
  if (scope === undefined) return jsonError("Say whose AI questions to delete", 400);

  let whose = "all users";
  if (typeof scope === "number") {
    const rows = await getSql()`SELECT email FROM users WHERE id = ${scope}`;
    if (!rows[0]) return jsonError("User not found", 404);
    whose = rows[0].email as string;
  } else if (scope === null) {
    whose = "removed users";
  }
  const cleared = await clearAiText(scope);
  await logActivity(auth.user.id, "Deleted AI question text", `${whose}: ${cleared} question${cleared === 1 ? "" : "s"}`);
  return NextResponse.json({ ok: true, cleared });
}
