/**
 * How long the text of AI questions and answers is kept, in days: AI_RETENTION_DAYS, 90 by default.
 * After that the question and the answer are cleared; the date, the user and the token counts stay,
 * for usage and cost figures. The privacy notice states this period (lib/privacy.ts), and the
 * server's nightly "gaja backup" applies the same setting before it writes the backup.
 */
export function aiRetentionDays(): number {
  const days = Number(process.env.AI_RETENTION_DAYS);
  return Number.isInteger(days) && days >= 1 && days <= 9999 ? days : 90;
}

/** How long the server keeps its nightly database backups (deploy/server/gaja). */
export const BACKUP_DAYS = 14;
