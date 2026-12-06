import "server-only";
import { getSql } from "./db";
import { aiRetentionDays } from "./retention";

/**
 * The stored AI questions and answers (table ai_questions), for the super admin's page.
 *
 * Where they are: this table on the dashboard's own database (on the server's encrypted disk in
 * Mumbai, and in its backups for up to 14 days), the user's browser tab until they close it or
 * sign out, and Anthropic for up to 30 days (see the privacy notice).
 */

const ISO = `'YYYY-MM-DD"T"HH24:MI:SS"Z"'`;
const HAS_TEXT = "(q.question IS NOT NULL OR q.answer IS NOT NULL)";

export type AiRecordsByUser = {
  /** null for questions whose user account has since been removed. */
  userId: number | null;
  name: string | null;
  email: string | null;
  questions: number;
  withText: number;
  oldestWithText: string | null;
};

export type AiRecordStats = {
  retentionDays: number;
  questions: number;
  withText: number;
  oldestWithText: string | null;
  byUser: AiRecordsByUser[];
};

/** Clears question and answer text older than the retention period; returns how many were cleared. */
export async function purgeExpiredAiText(): Promise<number> {
  const rows = await getSql()`
    WITH cleared AS (
      UPDATE ai_questions SET question = NULL, answer = NULL
      WHERE created_at < now() - make_interval(days => ${aiRetentionDays()})
        AND (question IS NOT NULL OR answer IS NOT NULL)
      RETURNING 1)
    SELECT COUNT(*)::int AS n FROM cleared`;
  return (rows[0]?.n as number) ?? 0;
}

export async function aiRecordStats(): Promise<AiRecordStats> {
  const rows = await getSql().query(`
    SELECT q.user_id AS "userId", u.name, u.email,
           COUNT(*)::int AS questions,
           COUNT(*) FILTER (WHERE ${HAS_TEXT})::int AS "withText",
           to_char(MIN(q.created_at) FILTER (WHERE ${HAS_TEXT}) AT TIME ZONE 'UTC', ${ISO}) AS "oldestWithText"
    FROM ai_questions q LEFT JOIN users u ON u.id = q.user_id
    GROUP BY q.user_id, u.name, u.email
    ORDER BY "withText" DESC, questions DESC`);
  const byUser = rows as unknown as AiRecordsByUser[];
  const oldest = byUser.map((u) => u.oldestWithText).filter((d): d is string => !!d).sort()[0] ?? null;
  return {
    retentionDays: aiRetentionDays(),
    questions: byUser.reduce((n, u) => n + u.questions, 0),
    withText: byUser.reduce((n, u) => n + u.withText, 0),
    oldestWithText: oldest,
    byUser,
  };
}

/**
 * Clears question and answer text now: everyone's ("all"), one user's (their id), or that of
 * removed accounts (null). Returns how many questions were cleared.
 */
export async function clearAiText(scope: "all" | number | null): Promise<number> {
  const sql = getSql();
  const rows =
    scope === "all"
      ? await sql`
          WITH cleared AS (UPDATE ai_questions SET question = NULL, answer = NULL
                           WHERE question IS NOT NULL OR answer IS NOT NULL RETURNING 1)
          SELECT COUNT(*)::int AS n FROM cleared`
      : scope === null
        ? await sql`
            WITH cleared AS (UPDATE ai_questions SET question = NULL, answer = NULL
                             WHERE user_id IS NULL AND (question IS NOT NULL OR answer IS NOT NULL) RETURNING 1)
            SELECT COUNT(*)::int AS n FROM cleared`
        : await sql`
            WITH cleared AS (UPDATE ai_questions SET question = NULL, answer = NULL
                             WHERE user_id = ${scope} AND (question IS NOT NULL OR answer IS NOT NULL) RETURNING 1)
            SELECT COUNT(*)::int AS n FROM cleared`;
  return (rows[0]?.n as number) ?? 0;
}
