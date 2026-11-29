import type { Metadata } from "next";
import { MessagesApp } from "@/components/messaging/messages-app";
import { loadMessagingWorkspace } from "@/components/messaging/workspace-data";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Messages | Sīrah workspace", robots: { index: false, follow: false } };

/** Managers and the super admin. The workspace layout has already checked
 * sign-in; messaging resolves its own identity and refuses other roles. */
export default async function AdminMessagesPage({ searchParams }: { searchParams: Promise<{ c?: string }> }) {
  const data = await loadMessagingWorkspace();
  if (!data || (data.viewer.role !== "MANAGER" && data.viewer.role !== "SUPER_ADMIN")) {
    return <p style={{ padding: 28, textAlign: "center", opacity: 0.75 }}>Messaging is available to Sīrah managers and the super admin.</p>;
  }
  return <MessagesApp data={data} workspaceLabel="Sīrah workspace · Beyond Chronology" progressBase="/admin/sirah/progress" initialConversation={(await searchParams).c ?? null} />;
}
