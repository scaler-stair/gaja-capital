import type { Metadata } from "next";
import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { latestConsent } from "@/lib/consent";
import { formatTimestamp } from "@/lib/format";
import { PageHeader, Panel } from "@/components/ui";
import { PasswordForm } from "@/components/password-form";
import { WithdrawConsent } from "@/components/privacy/withdraw-consent";

export const metadata: Metadata = { title: "Account" };

export default async function AccountPage() {
  const user = await requireUser();
  const consent = await latestConsent(user.id);
  return (
    <div className="max-w-xl space-y-8">
      <PageHeader title="Your account" lead={`Signed in as ${user.email}.`} />
      <Panel title="Password" description="Changing your password signs you out on every other device.">
        <PasswordForm />
      </Panel>
      <Panel
        id="privacy"
        title="Privacy and consent"
        description={
          consent?.action === "granted"
            ? `You accepted the privacy notice (version ${consent.notice_version}) on ${formatTimestamp(consent.created_at)}.`
            : undefined
        }
      >
        <div className="space-y-4">
          <p className="text-sm leading-relaxed text-ink-2">
            The{" "}
            <Link href="/privacy" className="font-medium text-ink underline underline-offset-4">
              privacy notice
            </Link>{" "}
            explains what personal data the dashboard holds about you, why, where it is kept, and how to ask for a
            copy, a correction or erasure.
          </p>
          <WithdrawConsent />
        </div>
      </Panel>
    </div>
  );
}
