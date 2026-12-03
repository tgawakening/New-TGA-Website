import { z } from "zod";

/* The Majlis: shared vocabulary for the server (lib/majlis) and the client
 * components (components/majlis). Every status / kind stored as a String
 * column is validated with these zod enums before it is written or trusted. */

export const SpaceKind = z.enum(["noticeboard", "salam", "barakah", "group", "dm"]);
export type SpaceKind = z.infer<typeof SpaceKind>;

/** Conversation.type values the Majlis writes (Phase 1 rows are "DIRECT"). */
export const MAJLIS_TYPE = { space: "SPACE", dm: "MEMBER_DM" } as const;
export const MAJLIS_CONTEXT = "MAJLIS";

export const Visibility = z.enum(["members", "private"]);
export type Visibility = z.infer<typeof Visibility>;

/** The small reaction set. Stored as these keys, rendered as emoji. */
export const REACTIONS = { heart: "❤️", dua: "🤲", celebrate: "🎉", insight: "💡", agree: "👍" } as const;
export const ReactionKey = z.enum(["heart", "dua", "celebrate", "insight", "agree"]);
export type ReactionKey = z.infer<typeof ReactionKey>;
export const REACTION_LABEL: Record<ReactionKey, string> = { heart: "Love", dua: "Du‘ā’", celebrate: "Celebrate", insight: "Insightful", agree: "Agree" };

export const ReportReason = z.enum(["spam", "harassment", "inappropriate", "misinformation", "other"]);
export type ReportReason = z.infer<typeof ReportReason>;
export const REPORT_REASON_LABEL: Record<ReportReason, string> = {
  spam: "Spam or advertising",
  harassment: "Harassment or a personal attack",
  inappropriate: "Inappropriate content",
  misinformation: "Misleading information",
  other: "Something else",
};

export const ReportStatus = z.enum(["OPEN", "DISMISSED", "ACTIONED"]);
export type ReportStatus = z.infer<typeof ReportStatus>;

export const ModerationKind = z.enum(["DISMISS", "REMOVE_MESSAGE", "MUTE_USER", "BAN_USER", "LIFT"]);
export type ModerationKind = z.infer<typeof ModerationKind>;

export const RestrictionKind = z.enum(["BLOCK", "MUTE"]);
export type RestrictionKind = z.infer<typeof RestrictionKind>;

export type MajlisRole = "SUPER_ADMIN" | "MANAGER" | "COMMUNITY_LEAD";

/* ---------- views sent to the client ---------- */

export type MemberCardData = {
  userId: string;
  name: string;
  field: string | null;
  interests: string[];
  bio: string | null;
  location: string | null;
  website: string | null;
  linkedin: string | null;
  /** "Teacher", "Staff" or null for a student member. */
  badge: string | null;
  isSelf: boolean;
  blocked: boolean;
  muted: boolean;
};

export type ProfileForm = {
  displayName: string;
  field: string;
  interests: string[];
  bio: string;
  visibility: Visibility;
  website: string;
  linkedin: string;
  location: string;
};

export type AttachmentView = { id: string; filename: string; contentType: string; sizeBytes: number };

export type ReactionView = { key: ReactionKey; count: number; mine: boolean };

export type MessageView = {
  id: string;
  sequence: number;
  parentId: string | null;
  author: { principalId: string; userId: string | null; name: string; badge: string | null };
  mine: boolean;
  /** Null when deleted or removed (moderators still see the text via `moderatorBody`). */
  body: string | null;
  state: "ok" | "deleted" | "removed";
  moderatorBody: string | null;
  createdAt: string;
  editedAt: string | null;
  pinned: boolean;
  replyCount: number;
  lastReplyAt: string | null;
  reactions: ReactionView[];
  attachments: AttachmentView[];
  reported: boolean;
};

export type ConversationSummary = {
  id: string;
  kind: SpaceKind;
  title: string;
  description: string | null;
  unread: number;
  lastMessage: { author: string; body: string; at: string } | null;
  /** DM only: the other member. */
  other: { userId: string; name: string } | null;
  joined: boolean;
  memberCount: number | null;
};

export type ConversationDetail = ConversationSummary & {
  canPost: boolean;
  /** Why posting is closed, in plain words, when it is. */
  postNote: string | null;
  canModerate: boolean;
  canPin: boolean;
  slowModeSeconds: number | null;
  lastReadSequence: number;
  pinned: MessageView[];
  messages: MessageView[];
  hasEarlier: boolean;
  serverTime: string;
};

export type PollResult = { changed: MessageView[]; serverTime: string; lastSequence: number };

export type ThreadView = { parent: MessageView; replies: MessageView[]; serverTime: string };

export const SPACE_META: Record<Exclude<SpaceKind, "group" | "dm">, { slug: string; title: string; description: string; staffOnly: boolean }> = {
  noticeboard: { slug: "noticeboard", title: "Noticeboard", description: "News and notices from the team. Members can read and react.", staffOnly: true },
  salam: { slug: "salam", title: "Salām Corner", description: "Say salām and introduce yourself to the community.", staffOnly: false },
  barakah: { slug: "barakah", title: "Barakah Board", description: "Share your wins, big and small, and celebrate each other's.", staffOnly: false },
};

export const MESSAGE_MAX = 4000;
export const SPACE_KEY = (slug: string) => `majlis:space:${slug}`;

export const ProfileInput = z.object({
  displayName: z.string().trim().max(120),
  field: z.string().trim().max(120),
  interests: z.array(z.string().trim().min(1).max(40)).max(12),
  bio: z.string().trim().max(1500),
  visibility: Visibility,
  website: z.string().trim().max(300).refine((v) => v === "" || /^https:\/\/[^\s]+$/i.test(v), "Use a link that starts with https://"),
  linkedin: z.string().trim().max(300).refine((v) => v === "" || /^https:\/\/([a-z]{2,3}\.)?linkedin\.com\/[^\s]+$/i.test(v), "Use your LinkedIn profile link (https://linkedin.com/...)"),
  location: z.string().trim().max(120),
});

export function parseInterests(value: string | null): string[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string").slice(0, 12) : [];
  } catch {
    return value.split(",").map((v) => v.trim()).filter(Boolean).slice(0, 12);
  }
}
