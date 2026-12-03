/* DESIGN PREVIEW sample data for the classroom, account and messages pages
 * (app/(app)/preview/classroom). Shapes match the real loaders exactly; no
 * student data is read. Never imported by a real route. */
import type { StudentSessionView } from "@/lib/lms/schedule";
import type { StudentAnnouncement, StudentResource } from "@/lib/lms/content";
import type { MessagingWorkspace } from "@/components/messaging/workspace-data";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

function session(id: string, title: string, startsAt: Date, phase: StudentSessionView["phase"], extra: Partial<StudentSessionView> = {}): StudentSessionView {
  return {
    id,
    cohortId: "cohort_2026",
    title,
    startsAt,
    endsAt: new Date(startsAt.getTime() + 90 * 60 * 1000),
    durationMin: 90,
    status: phase === "cancelled" ? "CANCELLED" : phase === "past" ? "ENDED" : "SCHEDULED",
    phase,
    zoomMeetingId: "preview",
    zoomStartedAt: null,
    zoomEndedAt: null,
    host: { id: "host_1", email: "teacher@example.test", licensed: true, active: true },
    joinPath: `#join-${id}`,
    startPath: `#start-${id}`,
    window: phase === "live" ? "open" : phase === "past" ? "ended" : "not_open",
    joinable: phase === "live",
    ...extra,
  } as StudentSessionView;
}

export function classroomFixture(now: Date, state: "full" | "live" | "empty" = "full") {
  const at = (days: number, hour = 18) => {
    const d = new Date(now.getTime() + days * DAY);
    d.setUTCHours(hour, 0, 0, 0);
    return d;
  };
  const past = [
    session("s1", "Arabia before the Prophet ﷺ: tribes, trade and belief", at(-21), "past"),
    session("s2", "The year of the Elephant and the birth of the Prophet ﷺ", at(-14), "past"),
    session("s3", "Youth, trade and the trust of Makkah", at(-7), "past"),
  ];
  const nextLive = state === "live"
    ? session("s4", "The first revelation in the cave of Ḥirāʾ", new Date(now.getTime() - 20 * 60 * 1000), "live")
    : session("s4", "The first revelation in the cave of Ḥirāʾ", new Date(now.getTime() + 2 * DAY + 3 * HOUR), "upcoming");
  const upcoming = [
    nextLive,
    session("s5", "The private call: the first three years", at(9), "upcoming"),
    session("s6", "The public call and the response of Quraysh", at(16), "upcoming"),
  ];
  const empty = state === "empty";

  const resources: StudentResource[] = empty ? [] : [
    { id: "r1", title: "Reading: the political map of 6th-century Arabia", kind: "FILE", href: "#", fileName: "arabia-map.pdf", sessionId: "s1", sessionTitle: past[0].title, publishedAt: at(-21), contentType: "application/pdf", sizeBytes: 2_400_000 },
    { id: "r2", title: "Slides: the year of the Elephant", kind: "FILE", href: "#", fileName: "week-2-slides.pdf", sessionId: "s2", sessionTitle: past[1].title, publishedAt: at(-14), contentType: "application/pdf", sizeBytes: 5_100_000 },
    { id: "r3", title: "Glossary of names and places", kind: "FILE", href: "#", fileName: "glossary.pdf", sessionId: null, sessionTitle: null, publishedAt: at(-10), contentType: "application/pdf", sizeBytes: 640_000 },
    { id: "r4", title: "Further reading: al-Raḥīq al-Makhtūm, chapter 3", kind: "LINK", href: "#", sessionId: null, sessionTitle: null, publishedAt: at(-6), contentType: null, sizeBytes: null },
  ];
  const announcements: StudentAnnouncement[] = empty ? [] : [
    { id: "a1", title: "Week 4 starts a little later", body: "This Sunday's class begins at 7 pm UK time instead of 6 pm. The joining link opens fifteen minutes before, as usual.", publishedAt: at(-1) },
  ];

  return {
    data: { lessons: [], courseMaterials: [], announcements: [] },
    completedIds: new Set<string>(),
    live: empty ? { upcoming: [], past: [], next: null } : { upcoming, past, next: nextLive },
    phase5: { resources, announcements, calendar: null, inbox: { href: "/seerah/classroom/notifications", unread: empty ? 0 : 2 } },
    recordings: empty ? [] : past.slice(0, 2).map((item) => ({ sessionId: item.id, href: `#recording-${item.id}` })),
    tasks: empty ? [] : [
      { id: "t1", title: "Reflection: what changed in Makkah after the year of the Elephant?", submitted: true, sessionId: "s2", recordingId: null, externalRecordingId: null },
      { id: "t2", title: "Map the trade routes of Quraysh", submitted: false, sessionId: "s3", recordingId: null, externalRecordingId: null },
    ],
  };
}

export const inboxFixture = (now: Date) => [
  { id: "n1", title: "New resource: Glossary of names and places", body: "Your teacher shared a glossary for the first term.", link: "#", readAt: null, createdAt: new Date(now.getTime() - 3 * HOUR) },
  { id: "n2", title: "Time change for Sunday's class", body: "Week 4 begins at 7 pm UK time instead of 6 pm.", link: "#", readAt: null, createdAt: new Date(now.getTime() - DAY) },
  { id: "n3", title: "Your reflection was returned", body: "Ustādh Yusuf left feedback on your week 2 reflection.", link: "#", readAt: new Date(now.getTime() - 2 * DAY), createdAt: new Date(now.getTime() - 3 * DAY) },
];

export function accountFixture(now: Date) {
  const iso = (days: number) => new Date(now.getTime() + days * DAY).toISOString();
  return {
    serverNow: now.toISOString(),
    nextLiveClass: { title: "The first revelation in the cave of Ḥirāʾ", startsAt: iso(0.4), when: "Sunday 7 December, 6:00 pm", zone: "UK time", live: false, joinable: false, joinPath: "#" },
    latestRecording: { title: "Youth, trade and the trust of Makkah", href: "#", external: false },
    recentRecordings: [],
    resourceCount: 4,
    inbox: { href: "/seerah/classroom/notifications", unread: 2 },
    sponsors: [],
    user: {
      id: "preview",
      currentSirahOnly: true,
      showAdminLink: false,
      showTeachingLink: false,
      sirahOrders: [
        { id: "o1", reference: "SIR-24817", plan: "MONTHLY", method: "STRIPE", currency: "GBP", amountMinor: 2500, paymentState: "PAID", enrolmentState: "ACTIVE", createdAt: iso(-40), paidCount: 2, cancelled: false, nextBillingAt: iso(12), accessEndsAt: null, renewalCycle: { billingDay: 7, graceDay: 14 } },
      ],
      fullName: "Amina Rahman",
      email: "amina@example.test",
      phoneCountryCode: "+44",
      phoneNumber: "7700900123",
      canManageStripeBilling: true,
      studentProfile: { countryCode: "GB", countryName: "United Kingdom", timezone: "Europe/London" },
      enrollments: [],
      registrations: [],
      subscriptions: [{ status: "ACTIVE", currentPeriodEnd: iso(12), cancelAtPeriodEnd: false }],
    },
  };
}

export const PREVIEW_VIEWER_PRINCIPAL = "principal_student";

export function messagingFixture(): MessagingWorkspace {
  const teacher = { name: "Ustādh Yusuf Karim", email: "yusuf@example.test", kind: "STAFF" as const, label: "Teacher", userId: "u_t" };
  const lead = { name: "Sr Maryam Idris", email: "maryam@example.test", kind: "STAFF" as const, label: "Community lead", userId: "u_l" };
  const thread = (id: string, counterpart: typeof teacher) => ({ id, cohort: "2026", cohortLabel: "2026 cohort", counterpart, progress: null, counterpartRead: "0", reminderTasks: [], appreciateTasks: [], reviewTaskId: null });
  return {
    viewer: { principalId: PREVIEW_VIEWER_PRINCIPAL, role: "STUDENT", email: "amina@example.test", isStaff: false },
    threads: [thread("c1", teacher), thread("c2", lead)],
    initialList: [
      { id: "c1", lastReadSequence: "3", unread: 1, lastMessage: { id: "m4", body: "Yes, the second edition is fine. Chapter 3 lines up with this week.", sequence: "4", senderPrincipalId: "principal_teacher", createdAt: new Date(Date.now() - 40 * 60 * 1000).toISOString(), deletedAt: null } },
      { id: "c2", lastReadSequence: "1", unread: 0, lastMessage: { id: "m9", body: "Welcome to the cohort. Do say if anything about the schedule is unclear.", sequence: "1", senderPrincipalId: "principal_lead", createdAt: new Date(Date.now() - 5 * DAY).toISOString(), deletedAt: null } },
    ],
    contacts: [],
    broadcasts: {},
  } as MessagingWorkspace;
}

export function messageThreadFixture() {
  const t = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60 * 1000).toISOString();
  const m = (sequence: number, sender: string, body: string, minutesAgo: number) => ({ id: `m${sequence}`, conversationId: "c1", senderPrincipalId: sender, sequence: String(sequence), body, createdAt: t(minutesAgo), editedAt: null, deletedAt: null, attachments: [] });
  return [
    m(1, PREVIEW_VIEWER_PRINCIPAL, "Assalāmu ʿalaykum. For the further reading, is the second edition of al-Raḥīq al-Makhtūm acceptable? It is the one I have at home.", 180),
    m(2, "principal_teacher", "Wa ʿalaykum as-salām, Dr Amina. Good question.", 150),
    m(3, PREVIEW_VIEWER_PRINCIPAL, "Thank you. I also wanted to ask whether the reflection should cite sources.", 120),
    m(4, "principal_teacher", "Yes, the second edition is fine. Chapter 3 lines up with this week.", 40),
  ];
}
