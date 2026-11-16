"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { button } from "@/components/ui";

/** The explicit, unticked-by-default agreement that DPDP consent requires. */
export function ConsentForm() {
  const router = useRouter();
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function accept(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/consent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "grant" }),
      });
      if (res.ok) {
        router.replace("/");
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

  async function decline() {
    setBusy(true);
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
    router.replace("/login");
    router.refresh();
  }

  return (
    <form onSubmit={accept} className="space-y-4">
      <label className="flex items-start gap-3 text-sm leading-relaxed text-ink">
        <input
          type="checkbox"
          checked={agreed}
          onChange={(e) => setAgreed(e.target.checked)}
          className="mt-1 h-4 w-4 shrink-0 rounded border-rule-strong accent-navy"
        />
        <span>
          I have read this notice and I agree to my personal data being used as it describes, including the processing
          of my questions by the AI assistant.
        </span>
      </label>
      {error && (
        <p role="alert" className="rounded-lg bg-high/10 px-3 py-2 text-sm text-high-ink">
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={!agreed || busy} className={button.primary}>
          {busy ? "Saving..." : "Agree and continue"}
        </button>
        <button type="button" onClick={decline} disabled={busy} className={button.secondary}>
          Decline and sign out
        </button>
      </div>
    </form>
  );
}
