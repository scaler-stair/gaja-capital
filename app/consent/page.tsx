import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { BRAND } from "@/lib/brand";
import { GajaLogo } from "@/components/brand";
import { PrivacyNotice } from "@/components/privacy/notice";
import { ConsentForm } from "@/components/privacy/consent-form";

export const metadata: Metadata = { title: "Your consent" };

/** Shown once after sign-in, and again whenever the notice changes. Nothing else opens until it is accepted. */
export default async function ConsentPage() {
  const user = await requireUser({ allowUnconsented: true });
  if (user.consented) redirect("/");

  return (
    <main className="min-h-screen bg-paper">
      <header className="bg-navy px-6 py-6 sm:px-12">
        <GajaLogo tone="dark" />
      </header>
      <div className="mx-auto w-full max-w-2xl px-6 py-10 sm:px-8">
        <h1 className="font-serif text-[1.9rem] font-medium leading-[1.15] text-ink">Before you continue</h1>
        <p className="mt-2 text-[0.95rem] leading-relaxed text-ink-2">
          {user.name}, {BRAND.product} holds some personal data about you in order to work. Please read how it is used
          and confirm that you agree. You can withdraw your agreement at any time from your account.
        </p>
        <div className="mt-8 rounded-xl border border-rule bg-surface p-6">
          <PrivacyNotice />
        </div>
        <div className="mt-6 rounded-xl border border-rule bg-surface p-6">
          <ConsentForm />
        </div>
      </div>
    </main>
  );
}
