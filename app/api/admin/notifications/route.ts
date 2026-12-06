import { NextResponse } from "next/server";
import { requireFullAdmin } from "@/lib/auth/admin-actor";
import { getAdminNotifications } from "@/services/admin.service";
import { superAdminUnreadMessages } from "@/lib/messaging/admin-unread";

export async function GET(request: Request) {
  const denied = await requireFullAdmin(request);
  if (denied instanceof Response) return denied;

  try {
    const [notifications, messageUnread] = await Promise.all([getAdminNotifications(), superAdminUnreadMessages()]);
    return NextResponse.json({ notifications, messageUnread }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Could not load admin notifications." },
      { status: 500 },
    );
  }
}
