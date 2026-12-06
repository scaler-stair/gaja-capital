import type { Metadata } from "next";
import { maxUsers, requireSuperAdmin } from "@/lib/auth";
import { listUsers } from "@/lib/data";
import { PageHeader } from "@/components/ui";
import { UsersPanel } from "@/components/admin/users-panel";
import { AiRecordsPanel } from "@/components/admin/ai-records-panel";
import { aiRecordStats, purgeExpiredAiText } from "@/lib/ai-records";
import { BACKUP_DAYS } from "@/lib/retention";

export const metadata: Metadata = { title: "Users and access" };

export default async function AdminPage() {
  const me = await requireSuperAdmin();
  const users = await listUsers();
  const limit = maxUsers();
  // The server also clears expired text every night; doing it here keeps this page exact.
  await purgeExpiredAiText();
  const aiStats = await aiRecordStats();

  return (
    <div className="space-y-8">
      <PageHeader
        title="Users and access"
        lead={`${users.length} of ${limit} user accounts in use. Super admins upload reports and manage access; members can read every report and use the AI assistant.`}
      />
      <UsersPanel users={users} maxUsers={limit} currentUserId={me.id} />
      <AiRecordsPanel stats={aiStats} backupDays={BACKUP_DAYS} />
    </div>
  );
}
