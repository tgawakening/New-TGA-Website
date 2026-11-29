import { NextResponse } from "next/server";
import { requireAdminAccess } from "@/lib/auth/admin";
import { getAdminNotifications } from "@/services/admin.service";
import { superAdminUnreadMessages } from "@/lib/messaging/admin-unread";

export async function GET(request: Request) {
  const unauthorized = requireAdminAccess(request);
  if (unauthorized) return unauthorized;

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
