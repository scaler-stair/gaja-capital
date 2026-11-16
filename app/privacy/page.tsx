import type { Metadata } from "next";
import Link from "next/link";
import { BRAND } from "@/lib/brand";
import { GajaLogo } from "@/components/brand";
import { PrivacyNotice } from "@/components/privacy/notice";

export const metadata: Metadata = { title: "Privacy notice" };

/** Public on purpose: a person must be able to read the notice before they sign in. */
export default function PrivacyPage() {
  return (
    <main className="min-h-screen bg-paper">
      <header className="bg-navy px-6 py-6 sm:px-12">
        <GajaLogo tone="dark" />
      </header>
      <div className="mx-auto w-full max-w-2xl px-6 py-10 sm:px-8">
        <h1 className="font-serif text-[1.9rem] font-medium leading-[1.15] text-ink">Privacy notice</h1>
        <p className="mt-2 text-[0.95rem] leading-relaxed text-ink-2">
          How {BRAND.product} uses the personal data of the people who sign in to it.
        </p>
        <div className="mt-8 rounded-xl border border-rule bg-surface p-6">
          <PrivacyNotice />
        </div>
        <p className="mt-6 text-sm">
          <Link href="/" className="font-medium text-ink underline underline-offset-4">
            Back to the dashboard
          </Link>
        </p>
      </div>
    </main>
  );
}
