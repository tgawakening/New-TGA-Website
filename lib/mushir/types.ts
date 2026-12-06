/* Mushir (مشير): shared shapes. Client-safe: no knowledge-base content here. */

/** Who a help document is for. Resolved on the server from the viewer's views. */
export type MushirAudience =
  | "everyone" // any signed-in account
  | "student"
  | "teacher"
  | "sponsor"
  | "staff" // Super Admin, Manager, Community Lead
  | "staff-manager" // Super Admin and Manager (review, students, payments)
  | "super-admin"
  /** A visitor who is not signed in (the login and password pages). Guest
   * docs are public: never about a role, never about anyone's data. Only
   * guests see them, and guests see nothing else. */
  | "guest";

export type MushirLink = { label: string; href: string };

export type MushirDoc = {
  id: string;
  title: string;
  /** Shown in the doc's audience only. A doc may serve several audiences. */
  audiences: MushirAudience[];
  /** Short label for a quick-reply chip; docs without one are retrieval-only. */
  chip?: string;
  /** Extra words people use for this topic (retrieval only, never shown). */
  keywords: string;
  /** The answer itself: short, plain sentences, written for the reader. */
  body: string;
  links?: MushirLink[];
  /** Only for viewers who have this launch-gated feature open (lib/app/launch-flags). */
  requiresFeature?: "majlis" | "members" | "sponsor" | "messages";
  /** Only for viewers who do NOT have this feature open (the Coming-soon version). */
  unlessFeature?: "majlis" | "members" | "sponsor" | "messages";
};

export type MushirSource = { id: string; title: string; href?: string };

/** How a reply was made, so the panel can label it honestly. */
export type MushirMode =
  | "llm" // a model answer grounded in the sources shown
  | "guided" // pre-written help (a chip, or Mushir is in guided mode)
  | "deferral" // a question of deen, deferred to teachers and scholars
  | "limit" // a daily cap was reached; guided help follows
  | "unknown"; // nothing in the help content covers it

export type MushirTurn = { role: "user" | "assistant"; content: string };

export type MushirReply = {
  reply: string;
  mode: MushirMode;
  sources: MushirSource[];
  links?: MushirLink[];
  /** Suggested follow-up chips (ids from the viewer's own topics). */
  suggestions?: MushirTopic[];
};

export type MushirTopic = { id: string; label: string };

export type MushirConfigResponse = {
  /** Whether model answers are on (MUSHIR_ENABLED). Guided help always works. */
  llm: boolean;
  firstName: string;
  topics: MushirTopic[];
  /** Not signed in: public help only, always guided (never a model answer). */
  guest?: boolean;
};

export const MUSHIR_LIMITS = {
  questionChars: 500,
  turnChars: 800,
  turns: 6,
} as const;
