"use client";

import type { ConversationDetail } from "@/lib/majlis/types";
import { MESSAGE_SOURCE } from "@/components/files/preview-source";
import { ConversationView } from "./conversation-view";
import { liveApi } from "./live-api";

/** The conversation view wired to the real server actions and routes. */
export function ConversationLive({ initial, memberHref }: { initial: ConversationDetail; memberHref: string | null }) {
  return <ConversationView key={initial.id} initial={initial} api={liveApi} fileSource={MESSAGE_SOURCE} backHref="/majlis" memberHref={memberHref} />;
}
