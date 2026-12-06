"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { button, Panel } from "@/components/ui";
import { formatTimestamp } from "@/lib/format";
import type { AiRecordStats } from "@/lib/ai-records";

/**
 * Where AI questions and answers are kept, for how long, and how to delete them now.
 * Clearing removes the question and answer text; the date, the user and the token counts stay.
 */
export function AiRecordsPanel({ stats, backupDays }: { stats: AiRecordStats; backupDays: number }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function clear(scope: "all" | number | null, label: string) {
    if (!window.confirm(`Delete the stored AI questions and answers of ${label}? This cannot be undone.`)) return;
    const key = String(scope);
    setBusy(key);
    setError("");
    setMessage("");
    const res = await fetch("/api/ai-records", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ scope }),
    });
    const data = (await res.json().catch(() => ({}))) as { error?: string; cleared?: number };
    setBusy(null);
    if (!res.ok) {
      setError(data.error ?? "The questions could not be deleted. Try again.");
      return;
    }
    setMessage(`Deleted the text of ${data.cleared ?? 0} question${data.cleared === 1 ? "" : "s"}.`);
    router.refresh();
  }

  return (
    <Panel
      id="ai-records"
      title="AI questions and answers"
      description={`Questions to the assistant and its answers are kept on the dashboard's own database for ${stats.retentionDays} days, then deleted automatically every night; backups hold them for up to ${backupDays} more days. The date, the person and the amount of AI processing stay, for usage figures. Each person's browser also keeps the current conversation until they close the tab or sign out. Anthropic deletes what it received within 30 days.`}
      action={
        stats.withText > 0 ? (
          <button type="button" disabled={busy !== null} onClick={() => clear("all", "all users")} className={button.danger}>
            Delete all now
          </button>
        ) : undefined
      }
    >
      {error && (
        <p role="alert" className="mb-3 rounded-lg bg-high/10 px-3 py-2 text-sm text-high-ink">
          {error}
        </p>
      )}
      {message && <p className="mb-3 rounded-lg bg-surface-2 px-3 py-2 text-sm text-ink-2">{message}</p>}
      {stats.questions === 0 ? (
        <p className="text-sm text-muted">No questions have been asked yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-rule text-xs text-muted">
              <tr>
                <th className="py-2 pr-3 font-medium">Person</th>
                <th className="px-3 py-2 text-right font-medium">Questions</th>
                <th className="px-3 py-2 text-right font-medium">With text stored</th>
                <th className="px-3 py-2 font-medium">Oldest stored</th>
                <th className="py-2 pl-3 text-right font-medium">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {stats.byUser.map((u) => {
                const label = u.userId === null ? "removed users" : (u.name ?? u.email ?? "this user");
                return (
                  <tr key={u.userId ?? "removed"} className="border-b border-rule last:border-0">
                    <td className="py-2.5 pr-3">
                      <div className="text-ink">{u.userId === null ? "Removed users" : u.name}</div>
                      {u.email && <div className="text-xs text-muted">{u.email}</div>}
                    </td>
                    <td className="tabular px-3 py-2.5 text-right text-ink-2">{u.questions}</td>
                    <td className="tabular px-3 py-2.5 text-right text-ink-2">{u.withText}</td>
                    <td className="tabular px-3 py-2.5 text-ink-2">{u.oldestWithText ? formatTimestamp(u.oldestWithText) : "None"}</td>
                    <td className="py-2.5 pl-3 text-right">
                      {u.withText > 0 && (
                        <button
                          type="button"
                          disabled={busy !== null}
                          onClick={() => clear(u.userId, label)}
                          className={button.danger}
                        >
                          {busy === String(u.userId) ? "Deleting..." : "Delete text"}
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}
