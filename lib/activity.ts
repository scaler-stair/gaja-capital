import "server-only";
import { headers } from "next/headers";
import { getSql } from "./db";
import { logError } from "./log";

export type Origin = { ip: string | null; userAgent: string | null };

/**
 * Where the current request came from. Behind the load balancer the caller's address is
 * the last entry of X-Forwarded-For: that entry is appended by the balancer itself, so a
 * client cannot forge it. Outside a request (background work) both values are null.
 */
export async function requestOrigin(): Promise<Origin> {
  try {
    const h = await headers();
    const forwarded = h.get("x-forwarded-for")?.split(",").pop()?.trim();
    return { ip: forwarded?.slice(0, 64) || null, userAgent: h.get("user-agent")?.slice(0, 300) || null };
  } catch {
    return { ip: null, userAgent: null };
  }
}

/**
 * Audit trail of sign-ins, document access, uploads, consent and account changes, with the
 * network address and browser of each request. Never blocks the action it records. In
 * production the app's database role may only add rows here: it cannot edit or delete them.
 */
export async function logActivity(userId: number | null, action: string, detail?: string): Promise<void> {
  try {
    const { ip, userAgent } = await requestOrigin();
    await getSql()`
      INSERT INTO activity (user_id, action, detail, ip, user_agent)
      VALUES (${userId}, ${action}, ${detail ?? null}, ${ip}, ${userAgent})`;
  } catch (err) {
    logError("Activity log write failed", err);
  }
}

/** Audit action for a sign-in attempt with an email address that has no account. */
export const UNKNOWN_EMAIL_ACTION = "Failed sign-in (no such account)";
