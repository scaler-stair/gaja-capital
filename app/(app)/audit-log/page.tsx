import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { requireSuperAdmin } from "@/lib/auth";
import { activityPage } from "@/lib/data";
import { UNKNOWN_EMAIL_ACTION } from "@/lib/activity";
import { formatTimestamp } from "@/lib/format";
import { button, EmptyState, PageHeader } from "@/components/ui";

export const metadata: Metadata = { title: "Audit log" };

const PAGE_SIZE = 25;

function pageHref(page: number): string {
  return page <= 1 ? "/audit-log" : `/audit-log?page=${page}`;
}

export default async function AuditLogPage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  await requireSuperAdmin();
  const requested = Number((await searchParams).page);
  const page = Number.isInteger(requested) && requested > 1 ? requested : 1;
  const { rows, total } = await activityPage(page, PAGE_SIZE);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  if (page > pages) redirect(pageHref(pages));

  const first = (page - 1) * PAGE_SIZE + 1;
  const last = first + rows.length - 1;

  return (
    <div className="space-y-6">
      <PageHeader title="Audit log" lead="Every sign-in, document view, upload, export, consent decision and access change, newest first. Entries cannot be edited or removed from the dashboard." />

      {total === 0 ? (
        <EmptyState title="Nothing recorded yet" body="Sign-ins, uploads and access changes appear here as they happen." />
      ) : (
        <>
          <div className="overflow-x-auto rounded-xl border border-rule bg-surface">
            <table className="w-full min-w-[820px] text-sm">
              <thead>
                <tr className="border-b border-rule text-left text-xs text-muted">
                  <th className="px-4 py-3 font-medium">When</th>
                  <th className="px-3 py-3 font-medium">Person</th>
                  <th className="px-3 py-3 font-medium">Action</th>
                  <th className="px-3 py-3 font-medium">Detail</th>
                  <th className="px-4 py-3 font-medium">Network address</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-rule">
                {rows.map((a) => (
                  <tr key={a.id} className="align-top">
                    <td className="tabular whitespace-nowrap px-4 py-3 text-ink-2">{formatTimestamp(a.created_at)}</td>
                    <td className="px-3 py-3 font-medium text-ink">{a.user_name ?? (a.action === UNKNOWN_EMAIL_ACTION ? "No account" : "Removed user")}</td>
                    <td className="px-3 py-3 text-ink">{a.action}</td>
                    <td className="break-words px-3 py-3 text-ink-2">{a.detail ?? ""}</td>
                    <td className="tabular whitespace-nowrap px-4 py-3 text-ink-2">{a.ip ?? ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <nav className="flex flex-wrap items-center justify-between gap-3" aria-label="Audit log pages">
            <p className="tabular text-sm text-muted">
              Showing {first} to {last} of {total}
            </p>
            <div className="flex items-center gap-2">
              {page > 1 ? (
                <Link href={pageHref(page - 1)} className={button.secondary} rel="prev">
                  <ChevronLeft className="h-4 w-4" aria-hidden />
                  Previous
                </Link>
              ) : (
                <span className={`${button.secondary} pointer-events-none opacity-50`} aria-disabled="true">
                  <ChevronLeft className="h-4 w-4" aria-hidden />
                  Previous
                </span>
              )}
              <span className="tabular px-1 text-sm text-ink-2">
                Page {page} of {pages}
              </span>
              {page < pages ? (
                <Link href={pageHref(page + 1)} className={button.secondary} rel="next">
                  Next
                  <ChevronRight className="h-4 w-4" aria-hidden />
                </Link>
              ) : (
                <span className={`${button.secondary} pointer-events-none opacity-50`} aria-disabled="true">
                  Next
                  <ChevronRight className="h-4 w-4" aria-hidden />
                </span>
              )}
            </div>
          </nav>
        </>
      )}
    </div>
  );
}
