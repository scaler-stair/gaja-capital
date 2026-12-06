import { NextResponse } from "next/server";
import { getSql } from "@/lib/db";
import { createSessionToken, SESSION_COOKIE, sessionCookieOptions } from "@/lib/auth";
import { crossSite, jsonError } from "@/lib/api";
import { logActivity, UNKNOWN_EMAIL_ACTION } from "@/lib/activity";
import { logError } from "@/lib/log";
import { DECOY_HASH, emailProblem, normalizeEmail, verifyPassword } from "@/lib/passwords";

const MAX_FAILURES = 5;
const LOCK_MINUTES = 15;

/**
 * One answer for an unknown email, a wrong password and a paused account, so the sign-in form
 * never reveals which email addresses have accounts. It states the pause rule, so someone who
 * is locked out knows to wait.
 */
const WRONG = `Email or password is incorrect. After ${MAX_FAILURES} failed attempts, sign-in is paused for ${LOCK_MINUTES} minutes.`;

type Claimed = { id: number; password_hash: string; active: boolean; session_version: number; failed_attempts: number };

export async function POST(req: Request) {
  if (crossSite(req)) return jsonError("Cross-site request blocked", 403);
  const body = (await req.json().catch(() => ({}))) as { email?: unknown; password?: unknown };
  const email = typeof body.email === "string" ? normalizeEmail(body.email) : "";
  const password = typeof body.password === "string" ? body.password : "";
  if (!email || !password) return jsonError("Enter your email and password", 400);

  let sql: ReturnType<typeof getSql>;
  let user: Claimed | undefined;
  let lockedId: number | null = null;
  try {
    sql = getSql();
    // Count the attempt before the password is checked, in one statement, so parallel
    // requests cannot all read "not locked" and slip past the limit. A success resets it.
    const claimed = await sql`
      UPDATE users SET
        failed_attempts = CASE WHEN locked_until IS NOT NULL AND locked_until <= now() THEN 1 ELSE failed_attempts + 1 END,
        locked_until = CASE
          WHEN (CASE WHEN locked_until IS NOT NULL AND locked_until <= now() THEN 1 ELSE failed_attempts + 1 END) >= ${MAX_FAILURES}
          THEN now() + make_interval(mins => ${LOCK_MINUTES}) ELSE NULL END
      WHERE email = ${email} AND (locked_until IS NULL OR locked_until <= now())
      RETURNING id, password_hash, active, session_version, failed_attempts`;
    user = claimed[0] as Claimed | undefined;
    if (!user) {
      const locked = await sql`SELECT id FROM users WHERE email = ${email} AND locked_until > now()`;
      lockedId = (locked[0]?.id as number | undefined) ?? null;
    }
  } catch (err) {
    logError("Sign-in could not reach the database", err);
    return jsonError("The dashboard cannot reach its database right now. Try again shortly.", 503);
  }

  if (!user) {
    // The same password-hash work as a real check, so the response time gives nothing away.
    await verifyPassword(password, DECOY_HASH);
    if (lockedId !== null) {
      await logActivity(lockedId, "Sign-in refused", "Sign-in paused after failed attempts");
    } else {
      // The email typed is recorded only if it looks like one, so a password typed into the
      // wrong box never reaches the audit trail.
      await logActivity(null, UNKNOWN_EMAIL_ACTION, emailProblem(email) ? "(not an email address)" : email.slice(0, 120));
    }
    return jsonError(WRONG, 401);
  }
  if (!(await verifyPassword(password, user.password_hash))) {
    const nowLocked = user.failed_attempts >= MAX_FAILURES;
    await logActivity(user.id, "Failed sign-in", nowLocked ? `Locked for ${LOCK_MINUTES} minutes` : undefined);
    return jsonError(WRONG, 401);
  }

  // Shown only after the correct password, so it reveals nothing to someone guessing.
  if (!user.active) {
    await sql`UPDATE users SET failed_attempts = 0, locked_until = NULL WHERE id = ${user.id}`;
    return jsonError("This account has been deactivated. Contact the administrator.", 403);
  }
  await sql`UPDATE users SET failed_attempts = 0, locked_until = NULL, last_login_at = now() WHERE id = ${user.id}`;
  await logActivity(user.id, "Signed in");
  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE, await createSessionToken(user.id, user.session_version), sessionCookieOptions());
  return res;
}
