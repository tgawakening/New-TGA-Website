import type { QueueData } from "./moderation";
import type { ConversationDetail, ConversationSummary, MemberCardData, MessageView, ProfileForm, ThreadView } from "./types";

/* SAMPLE DATA for the design preview (/preview/majlis) only. Fictional adult
 * members; never mixed into real data. */

const MIN = 60_000;
const H = 60 * MIN;

type Who = { principalId: string; userId: string; name: string; badge: string | null };
const P = {
  me: { principalId: "p-me", userId: "u-me", name: "Maryam Siddiqui", badge: null },
  amina: { principalId: "p-amina", userId: "u-amina", name: "Dr Amina Yusuf", badge: null },
  hamza: { principalId: "p-hamza", userId: "u-hamza", name: "Hamza Okafor", badge: null },
  kareem: { principalId: "p-kareem", userId: "u-kareem", name: "Ustadh Kareem", badge: "Teacher" },
  team: { principalId: "p-team", userId: "u-team", name: "Sumayyah (TGA team)", badge: "Team" },
  layla: { principalId: "p-layla", userId: "u-layla", name: "Layla Rahman", badge: null },
  idris: { principalId: "p-idris", userId: "u-idris", name: "Idris Bello", badge: null },
} satisfies Record<string, Who>;

let seq = 0;
function msg(now: Date, who: Who, minutesAgo: number, body: string, extra: Partial<MessageView> = {}): MessageView {
  seq += 1;
  return {
    id: `m${seq}`,
    sequence: seq,
    parentId: null,
    author: who,
    mine: who.principalId === P.me.principalId,
    body,
    state: "ok",
    moderatorBody: null,
    createdAt: new Date(now.getTime() - minutesAgo * MIN).toISOString(),
    editedAt: null,
    pinned: false,
    replyCount: 0,
    lastReplyAt: null,
    reactions: [],
    attachments: [],
    reported: false,
    ...extra,
  };
}

export function listsFixture(now: Date): { spaces: ConversationSummary[]; groups: ConversationSummary[]; dms: ConversationSummary[] } {
  const at = (m: number) => new Date(now.getTime() - m * MIN).toISOString();
  return {
    spaces: [
      { id: "noticeboard", kind: "noticeboard", title: "Noticeboard", description: "News and notices from the team.", unread: 1, lastMessage: { author: "Sumayyah (TGA team)", body: "Week 8 recording is up, and the reading list has been updated.", at: at(95) }, other: null, joined: true, memberCount: null },
      { id: "salam", kind: "salam", title: "Salām Corner", description: "Say salām and introduce yourself.", unread: 0, lastMessage: { author: "Idris Bello", body: "Wa ‘alaykum as-salām, welcome Layla!", at: at(300) }, other: null, joined: true, memberCount: null },
      { id: "barakah", kind: "barakah", title: "Barakah Board", description: "Share your wins, big and small.", unread: 4, lastMessage: { author: "Hamza Okafor", body: "Finished the whole of week 7's reading on my commute.", at: at(12) }, other: null, joined: true, memberCount: null },
    ],
    groups: [
      { id: "clinicians", kind: "group", title: "Clinicians and carers", description: "Doctors, nurses, therapists and carers.", unread: 2, lastMessage: { author: "Dr Amina Yusuf", body: "Has anyone written on mercy in clinical ethics?", at: at(48) }, other: null, joined: true, memberCount: 23 },
      { id: "educators", kind: "group", title: "Teachers and educators", description: "For people who teach.", unread: 0, lastMessage: null, other: null, joined: false, memberCount: 17 },
    ],
    dms: [
      { id: "dm-amina", kind: "dm", title: "Dr Amina Yusuf", description: null, unread: 1, lastMessage: { author: "Dr Amina Yusuf", body: "Thank you, I'd love to read it.", at: at(30) }, other: { userId: "u-amina", name: "Dr Amina Yusuf" }, joined: true, memberCount: null },
      { id: "dm-hamza", kind: "dm", title: "Hamza Okafor", description: null, unread: 0, lastMessage: { author: "Maryam Siddiqui", body: "See you on Thursday, in shā’ Allāh.", at: at(26 * 60) }, other: { userId: "u-hamza", name: "Hamza Okafor" }, joined: true, memberCount: null },
    ],
  };
}

export function spaceFixture(now: Date, kind: "barakah" | "dm" = "barakah"): { detail: ConversationDetail; thread: ThreadView } {
  seq = 0;
  if (kind === "dm") {
    const messages = [
      msg(now, P.amina, 26 * 60 + 40, "Salām Maryam! I saw your post on the Barakah Board about the week 6 reflection. Would you share how you structured it?"),
      msg(now, P.me, 26 * 60 + 20, "Wa ‘alaykum as-salām! Of course. I wrote one page per scene, then a short line on what it asks of me now."),
      msg(now, P.me, 26 * 60 + 19, "Here it is, with my notes in the margin.", { attachments: [{ id: "notes", filename: "week-6-reflection.pdf", contentType: "application/pdf", sizeBytes: 640_000 }] }),
      msg(now, P.amina, 34, "Jazākillāhu khayran. That's a lovely way to do it."),
      msg(now, P.amina, 30, "Thank you, I'd love to read it.", { reactions: [{ key: "heart", count: 1, mine: true }] }),
    ];
    const detail: ConversationDetail = {
      id: "dm-amina", kind: "dm", title: "Dr Amina Yusuf", description: null, unread: 0, lastMessage: null, other: { userId: "u-amina", name: "Dr Amina Yusuf" }, joined: true, memberCount: null,
      canPost: true, postNote: null, canModerate: false, canPin: true, slowModeSeconds: null, lastReadSequence: 3, pinned: [], messages, hasEarlier: false, serverTime: now.toISOString(),
    };
    return { detail, thread: { parent: messages[0], replies: [], serverTime: now.toISOString() } };
  }
  const pinned = msg(now, P.team, 3 * 24 * 60, "Welcome to the Barakah Board. Share a win from your week: a reading finished, a habit kept, a kindness. Celebrate each other generously.", { pinned: true, reactions: [{ key: "heart", count: 31, mine: true }, { key: "dua", count: 12, mine: false }] });
  const y1 = msg(now, P.layla, 26 * 60, "Alḥamdulillāh, I presented the Sīrah of the Year of Sorrow to my book club, and three of them have asked to join the next cohort.", { reactions: [{ key: "celebrate", count: 9, mine: false }, { key: "dua", count: 4, mine: true }], replyCount: 3, lastReplyAt: new Date(now.getTime() - 20 * H).toISOString() });
  const y2 = msg(now, P.idris, 25 * 60, "Mā shā’ Allāh Layla, that's beautiful.");
  const t1 = msg(now, P.amina, 75, "Small one: I kept my morning adhkār every day this week, even on night shifts. First time in months.", { reactions: [{ key: "dua", count: 6, mine: false }, { key: "heart", count: 3, mine: false }] });
  const t2 = msg(now, P.me, 52, "That's not small at all, Amina. Night shifts are hard enough.", { editedAt: new Date(now.getTime() - 50 * MIN).toISOString() });
  const t3 = msg(now, P.kareem, 40, "A reminder from this week's class: the Prophet ﷺ loved deeds that are consistent, even if small. This board is full of them.", { reactions: [{ key: "insight", count: 8, mine: true }, { key: "agree", count: 5, mine: false }] });
  const t4 = msg(now, P.hamza, 14, "Finished the whole of week 7's reading on my commute.");
  const t5 = msg(now, P.hamza, 12, "And started a study circle at work: four of us on Thursdays.", { reactions: [{ key: "celebrate", count: 2, mine: false }] });
  const removed = msg(now, P.idris, 8, "", { state: "removed", body: null });
  const messages = [pinned, y1, y2, t1, t2, t3, t4, t5, removed];
  seq = 100;
  const replies = [
    msg(now, P.hamza, 25 * 60 - 10, "Which book club is this? I'd love to bring my sister."),
    msg(now, P.layla, 24 * 60, "It's a small one at our local library. I'll message you the details!", { reactions: [{ key: "heart", count: 2, mine: false }] }),
    msg(now, P.me, 20 * 60, "This made my day. May Allāh put barakah in it."),
  ].map((r) => ({ ...r, parentId: y1.id }));
  const detail: ConversationDetail = {
    id: "barakah", kind: "barakah", title: "Barakah Board", description: "Share your wins, big and small, and celebrate each other's.", unread: 0, lastMessage: null, other: null, joined: true, memberCount: null,
    canPost: true, postNote: null, canModerate: false, canPin: false, slowModeSeconds: null, lastReadSequence: t2.sequence, pinned: [pinned], messages, hasEarlier: true, serverTime: now.toISOString(),
  };
  return { detail, thread: { parent: y1, replies, serverTime: now.toISOString() } };
}

/** A conversation with nothing in it yet: a new DM, or a quiet group. */
export function emptyConversationFixture(now: Date, kind: "dm" | "group"): ConversationDetail {
  const base = { unread: 0, lastMessage: null, joined: true, canPost: true, postNote: null, canModerate: false, canPin: false, slowModeSeconds: null, lastReadSequence: 0, pinned: [], messages: [], hasEarlier: false, serverTime: now.toISOString() };
  return kind === "dm"
    ? { ...base, id: "dm-hamza", kind: "dm", title: "Hamza Okafor", description: null, other: { userId: "u-hamza", name: "Hamza Okafor" }, memberCount: null }
    : { ...base, id: "educators", kind: "group", title: "Teachers and educators", description: "For people who teach.", other: null, memberCount: 17 };
}

export function directoryFixture(): MemberCardData[] {
  const base = { location: null, website: null, linkedin: null, isSelf: false, blocked: false, muted: false };
  return [
    { ...base, userId: "u-me", name: "Maryam Siddiqui", field: "Secondary education", interests: ["Seerah", "Teaching", "Arabic"], bio: "English teacher in Leeds. Here to learn the Sīrah properly and to bring it into my classroom with care.", badge: null, isSelf: true, location: "Leeds, UK" },
    { ...base, userId: "u-amina", name: "Dr Amina Yusuf", field: "Medicine", interests: ["Clinical ethics", "Seerah", "Mental health"], bio: "Emergency medicine registrar. Interested in what the Prophetic example teaches about mercy under pressure.", badge: null, location: "Birmingham, UK" },
    { ...base, userId: "u-hamza", name: "Hamza Okafor", field: "Software engineering", interests: ["Study circles", "History"], bio: "Backend engineer. Started a lunchtime study circle at work and always looking for good reading lists.", badge: null, location: "Lagos, Nigeria" },
    { ...base, userId: "u-layla", name: "Layla Rahman", field: "Clinical psychology", interests: ["Mental health", "Family", "Seerah"], bio: "Psychologist working with young adults. Curious about grief and patience in the Year of Sorrow.", badge: null, location: "Toronto, Canada" },
    { ...base, userId: "u-kareem", name: "Ustadh Kareem", field: "Islamic studies", interests: ["Seerah", "Arabic", "Teaching"], bio: "Teacher of the Sīrah cohort. Happy to point you to sources.", badge: "Teacher" },
    { ...base, userId: "u-idris", name: "Idris Bello", field: "Law", interests: ["History", "Ethics"], bio: "Solicitor. Reading the Sīrah alongside the history of treaties and covenants.", badge: null, location: "London, UK" },
  ];
}

export function profileFixture(): ProfileForm {
  return { displayName: "", field: "Secondary education", interests: ["Seerah", "Teaching", "Arabic"], bio: "English teacher in Leeds. Here to learn the Sīrah properly and to bring it into my classroom with care.", visibility: "members", website: "", linkedin: "https://linkedin.com/in/example", location: "Leeds, UK" };
}

export function queueFixture(now: Date): QueueData {
  const at = (m: number) => new Date(now.getTime() - m * MIN).toISOString();
  return {
    counts: { open: 3, actioned: 14, dismissed: 9 },
    open: [
      {
        id: "r1", status: "OPEN", reason: "spam", reasonLabel: "Spam or advertising", note: "Posted the same link in three spaces.", reporter: "Layla Rahman", createdAt: at(95), alsoReported: 2,
        message: { id: "m-spam", body: "Earn £500 a week from home!! Message me for the link, limited places", state: "ok", createdAt: at(110), conversationId: "salam", conversationTitle: "Salām Corner", editedAt: null },
        author: { principalId: "p-x", userId: "u-x", name: "Yasir Khan", sanction: null, priorActions: 1 },
        resolution: null,
      },
      {
        id: "r2", status: "OPEN", reason: "harassment", reasonLabel: "Harassment or a personal attack", note: null, reporter: "Dr Amina Yusuf", createdAt: at(40), alsoReported: 0,
        message: { id: "m-rude", body: "Honestly, people who work night shifts shouldn't be lecturing anyone about consistency.", state: "ok", createdAt: at(55), conversationId: "barakah", conversationTitle: "Barakah Board", editedAt: at(50) },
        author: { principalId: "p-idris", userId: "u-idris", name: "Idris Bello", sanction: null, priorActions: 0 },
        resolution: null,
      },
      {
        id: "r3", status: "OPEN", reason: "misinformation", reasonLabel: "Misleading information", note: "This date is wrong; the class covered it last week.", reporter: "Hamza Okafor", createdAt: at(12), alsoReported: 0,
        message: { id: "m-date", body: "The boycott lasted five years, not three.", state: "deleted", createdAt: at(20), conversationId: "clinicians", conversationTitle: "Clinicians and carers", editedAt: null },
        author: { principalId: "p-zara", userId: "u-zara", name: "Zara Ahmed", sanction: "Muted until 6 Dec, 14:00", priorActions: 1 },
        resolution: null,
      },
    ],
    recent: [
      {
        id: "r0", status: "ACTIONED", reason: "spam", reasonLabel: "Spam or advertising", note: null, reporter: "Idris Bello", createdAt: at(3 * 24 * 60), alsoReported: 0,
        message: { id: "m-old", body: "Buy followers cheap", state: "removed", createdAt: at(3 * 24 * 60 + 20), conversationId: "salam", conversationTitle: "Salām Corner", editedAt: null },
        author: { principalId: "p-y", userId: "u-y", name: "Unknown Seller", sanction: "Banned from the Majlis", priorActions: 2 },
        resolution: { by: "Sumayyah (TGA team)", at: at(3 * 24 * 60 - 30), action: "BAN_USER" },
      },
    ],
  };
}

/** The session page's Discussion tab: the class's Majlis group, open. */
export function classDiscussionFixture(now: Date): import("./class-group").ClassDiscussion {
  const { detail } = spaceFixture(now, "barakah");
  const pick = detail.messages.filter((m) => m.state === "ok").slice(-3);
  return { state: "open", id: "cohort-group", title: "Sīrah 2026 class discussion", description: "Talk about this week's class, ask questions and share notes.", joined: true, memberCount: 41, unread: 2, recent: pick };
}
