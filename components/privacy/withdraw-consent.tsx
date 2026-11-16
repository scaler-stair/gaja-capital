"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { button } from "@/components/ui";

/** Withdrawing is as easy as giving consent: one confirmed click, effective at once. */
export function WithdrawConsent() {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function withdraw() {
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/consent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "withdraw" }),
      });
      if (res.ok) {
        router.replace("/login");
        router.refresh();
        return;
      }
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      setError(data.error ?? "Your decision could not be saved. Try again.");
    } catch {
      setError("Could not reach the server. Check your connection and try again.");
    }
    setBusy(false);
  }

  if (!confirming) {
    return (
      <button type="button" onClick={() => setConfirming(true)} className={button.secondary}>
        Withdraw consent
      </button>
    );
  }
  return (
    <div className="space-y-3">
      <p className="text-sm leading-relaxed text-ink">
        Withdrawing signs you out now. You will not be able to use the dashboard until you accept the notice again.
        The administrator is told, so that your account can be closed if you wish.
      </p>
      {error && (
        <p role="alert" className="rounded-lg bg-high/10 px-3 py-2 text-sm text-high-ink">
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={withdraw} disabled={busy} className={button.primary}>
          {busy ? "Withdrawing..." : "Yes, withdraw and sign out"}
        </button>
        <button type="button" onClick={() => setConfirming(false)} disabled={busy} className={button.secondary}>
          Cancel
        </button>
      </div>
    </div>
  );
}
