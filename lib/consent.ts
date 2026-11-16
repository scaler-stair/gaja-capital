import "server-only";
import { getSql } from "./db";
import { logActivity, requestOrigin } from "./activity";
import { NOTICE_VERSION } from "./privacy";

export type ConsentRecord = { action: "granted" | "withdrawn"; notice_version: string; created_at: string };

/**
 * Adds one row to the consent ledger and mirrors it in the audit trail. Rows are never
 * changed afterwards, so the ledger shows who agreed to which notice, when and from where.
 */
export async function recordConsent(
  user: { id: number; email: string },
  action: "granted" | "withdrawn"
): Promise<void> {
  const { ip, userAgent } = await requestOrigin();
  await getSql()`
    INSERT INTO consents (user_id, user_email, notice_version, action, ip, user_agent)
    VALUES (${user.id}, ${user.email}, ${NOTICE_VERSION}, ${action}, ${ip}, ${userAgent})`;
  await logActivity(
    user.id,
    action === "granted" ? "Accepted privacy notice" : "Withdrew consent",
    `Notice version ${NOTICE_VERSION}`
  );
}

/** The user's latest decision, for the account page. */
export async function latestConsent(userId: number): Promise<ConsentRecord | null> {
  const rows = await getSql()`
    SELECT action, notice_version,
           to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at
    FROM consents WHERE user_id = ${userId}
    ORDER BY created_at DESC, id DESC LIMIT 1`;
  return (rows[0] as ConsentRecord | undefined) ?? null;
}
