import type { ClassSummary, LiveClassesData, SessionPageData } from "./live-classes";
import type { StudentTaskData } from "./student-task";
import type { ReviewSubmission, RosterEntry } from "./review";
import type { QueueData } from "./queue";
import { BUILT_IN_RUBRIC_ID, BUILT_IN_RUBRIC_NAME, DEFAULT_RUBRIC } from "./status";
import type { RubricSummary } from "./rubrics";

/* SAMPLE DATA for the design preview (/preview/classwork) only. Fictional
 * names; never mixed into real data. Dates are relative to `now` so the
 * countdowns and ages stay realistic. */

const H = 3_600_000;
const D = 24 * H;
const fmt = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", hour: "numeric", minute: "2-digit", timeZone: "Europe/London" });
const time = new Intl.DateTimeFormat("en-GB", { hour: "numeric", minute: "2-digit", timeZone: "Europe/London" });

const SAMPLE = "/preview/files/sample";

function cls(id: string, title: string, at: Date, week: number, extra: Partial<ClassSummary> = {}): ClassSummary {
  return { id, title, startsAt: at.toISOString(), when: fmt.format(at), time: time.format(at), durationMin: 90, phase: "past", joinable: false, joinHref: "#join", teacher: "Ustadh Kareem", week, recording: null, tasks: [], resourceCount: 0, ...extra };
}

export function liveFixture(now: Date, withLive = false): LiveClassesData {
  const next = cls("s8", "The Year of Sorrow and the journey to Ṭāʾif", new Date(now.getTime() + 2 * H + 14 * 60_000), 8, {
    phase: "upcoming",
    tasks: [{ id: "t8", title: "Reflection: what did patience look like in Makkah?", type: "reflection", dueAt: new Date(now.getTime() + 3 * D).toISOString(), chip: "not_started" }],
    resourceCount: 2,
  });
  const rec = (key: string, watched: boolean) => ({ kind: "bunny" as const, key, embed: "#", thumbnail: null, watched });
  return {
    allowed: true,
    zone: "Greenwich Mean Time",
    live: withLive ? [cls("live", "Ḥalaqah: reading circle, Week 8", new Date(now.getTime() - 20 * 60_000), 8, { phase: "live", joinable: true, tasks: [{ id: "t8b", title: "Bring one question for the circle", type: "notes", dueAt: null, chip: "submitted" }] })] : [],
    next,
    upcoming: [
      cls("s9", "Hijrah: the night journey to Yathrib", new Date(now.getTime() + 7 * D), 9, { phase: "upcoming" }),
      cls("s10", "Building the first mosque", new Date(now.getTime() + 14 * D), 10, { phase: "upcoming" }),
    ],
    past: [
      { week: 7, label: "Week 7", classes: [
        cls("s7", "The boycott of Banū Hāshim", new Date(now.getTime() - 6 * D), 7, { recording: rec("external:r7", false), resourceCount: 3, tasks: [{ id: "t7", title: "Map the boycott years", type: "worksheet", dueAt: null, chip: "needs_another_try" }, { id: "t7n", title: "Notes: the boycott years", type: "notes", dueAt: null, chip: "not_started", maySubmit: true }] }),
        cls("s7b", "Ḥalaqah: reading circle, Week 7", new Date(now.getTime() - 4 * D), 7, { recording: null, resourceCount: 1 }),
      ] },
      { week: 6, label: "Week 6", classes: [
        cls("s6", "Hijrah to Abyssinia", new Date(now.getTime() - 13 * D), 6, { recording: rec("external:r6", true), resourceCount: 2, tasks: [{ id: "t6", title: "Draw the route to Abyssinia", type: "drawing", dueAt: null, chip: "reviewed" }] }),
        cls("s6b", "The first believers", new Date(now.getTime() - 11 * D), 6, { recording: rec("external:r6b", true), resourceCount: 0, tasks: [{ id: "t6b", title: "Notes: who were the first believers?", type: "notes", dueAt: null, chip: "submitted" }] }),
      ] },
      { week: 5, label: "Week 5", classes: [cls("s5", "The first revelation", new Date(now.getTime() - 20 * D), 5, { recording: rec("external:r5", true), resourceCount: 1 })] },
    ],
    extras: [{ id: "x1", title: "Welcome to Beyond Chronology", added: "Mon 1 Sept", addedAt: new Date(now.getTime() - 30 * D).toISOString(), recording: rec("external:x1", true), tasks: [] }],
  };
}

export function sessionFixture(now: Date, kind: "upcoming" | "past"): SessionPageData {
  const live = liveFixture(now);
  const summary = kind === "upcoming" ? live.next! : { ...live.past[0].classes[0], recording: { kind: "bunny" as const, key: "external:r7", embed: "#", thumbnail: `${SAMPLE}/photo.png`, watched: false } };
  return {
    summary,
    cohortId: "Sīrah 2026",
    icsHref: "#",
    resources: [
      { id: "notes", title: "Reading notes: the Year of Sorrow", kind: "FILE", href: "#", fileHref: null, fileName: "reading-notes.pdf", sessionId: summary.id, sessionTitle: summary.title, publishedAt: now, contentType: "application/pdf", sizeBytes: 1_240_000 },
      { id: "deck", title: "Week slides", kind: "FILE", href: "#", fileHref: null, fileName: "Week 7 - The boycott.pptx", sessionId: summary.id, sessionTitle: summary.title, publishedAt: now, contentType: "application/vnd.openxmlformats-officedocument.presentationml.presentation", sizeBytes: 8_400_000 },
    ],
  };
}

const COMMENT_BASE = { authorName: "Ustadh Kareem", mine: false, isPrivate: false, hasAudio: false, audioDurationMs: null, visible: true };

export function submissionFixture(now: Date, state: "submitted" | "revise" | "reviewed" | "review"): ReviewSubmission {
  const staff = state === "review";
  const released = state === "revise" || state === "reviewed";
  return {
    id: "sub-maryam",
    taskId: "t7",
    student: { id: "maryam", name: "Maryam Siddiqui" },
    status: staff ? "IN_REVIEW" : released ? "RELEASED" : "SUBMITTED",
    outcome: state === "revise" ? "REVISE" : state === "reviewed" ? "COMPLETE" : null,
    submittedAt: new Date(now.getTime() - 26 * H).toISOString(),
    releasedAt: released ? new Date(now.getTime() - 2 * H).toISOString() : null,
    feedbackViewedAt: null,
    answer: "The boycott lasted three years. The Muslims and Banū Hāshim were pushed into the valley and could not buy food. People stayed patient and some Quraysh secretly helped.",
    link: null,
    files: [
      { id: "doc", filename: "my-worksheet.pdf", contentType: "application/pdf", sizeBytes: 420_000, previewStatus: "READY", pageCount: 3 },
      { id: "photo", filename: "map-photo.png", contentType: "image/png", sizeBytes: 690_000, previewStatus: "READY", pageCount: null },
    ],
    comments: staff || released
      ? [
          { ...COMMENT_BASE, id: "c1", authorRole: "TEACHER", body: "Lovely, careful work, Maryam. Your answer to question 1.2 is spot on.", createdAt: new Date(now.getTime() - 3 * H).toISOString() },
          ...(staff
            ? [
                { ...COMMENT_BASE, id: "c2", authorRole: "TEACHER", authorName: "You", mine: true, body: "Check whether she needs the larger-print worksheet next week.", isPrivate: true, visible: false, createdAt: new Date(now.getTime() - 2.5 * H).toISOString() },
                { ...COMMENT_BASE, id: "c3", authorRole: "TEACHER", authorName: "You", mine: true, body: null, hasAudio: true, audioDurationMs: 23_000, visible: false, createdAt: new Date(now.getTime() - 2 * H).toISOString() },
              ]
            : [{ ...COMMENT_BASE, id: "c3", authorRole: "TEACHER", body: null, hasAudio: true, audioDurationMs: 23_000, createdAt: new Date(now.getTime() - 2 * H).toISOString() }]),
          ...(state === "revise" ? [{ ...COMMENT_BASE, id: "c4", authorRole: "TEACHER", body: "Please look again at question 3 and add one example from the story.", createdAt: new Date(now.getTime() - 2 * H).toISOString() }] : []),
        ]
      : [],
    annotations: staff || released
      ? [
          { id: "a1", fileId: "doc", page: 1, type: "pin", x: 0.78, y: 0.33, w: null, h: null, path: null, body: "Spot on: a clear, careful answer.", color: "gold", released },
          { id: "a2", fileId: "doc", page: 1, type: "highlight", x: 0.14, y: 0.375, w: 0.72, h: 0.075, path: null, body: null, color: "teal", released },
          { id: "a3", fileId: "doc", page: 1, type: "pen", x: 0.15, y: 0.6, w: null, h: null, path: [[0.15, 0.62], [0.22, 0.6], [0.3, 0.63], [0.38, 0.6], [0.46, 0.625], [0.54, 0.6], [0.6, 0.62]], body: null, color: "rose", released },
          { id: "a4", fileId: "doc", page: 1, type: "pin", x: 0.62, y: 0.68, w: null, h: null, path: null, body: "Can you add an example here?", color: "rose", released },
        ]
      : [],
    score: staff ? 3 : state === "reviewed" ? 4 : state === "revise" ? 2 : null,
    scoreRubricId: null,
  };
}

/** Resources attached to the sample task: two files (the shared viewer's samples) and a link. */
export function taskResourcesFixture(now: Date): StudentTaskData["task"]["resources"] {
  const base = { fileHref: null, sessionId: "s7", sessionTitle: "The boycott of Banū Hāshim", publishedAt: now };
  return [
    { ...base, id: "notes", title: "Reading notes: the boycott years", kind: "FILE", href: "#", fileName: "reading-notes.pdf", contentType: "application/pdf", sizeBytes: 1_240_000 },
    { ...base, id: "photo", title: "Map of Makkah and the valley", kind: "FILE", href: "#", fileName: "map-photo.png", contentType: "image/png", sizeBytes: 674_000 },
    { ...base, id: "link", title: "Timeline: the Makkan years", kind: "LINK", href: "https://example.org/timeline", fileName: null, contentType: null, sizeBytes: null },
  ];
}

export function studentTaskFixture(now: Date, state: "not_started" | "submitted" | "revise" | "reviewed"): StudentTaskData {
  const chip = state === "not_started" ? "not_started" : state === "submitted" ? "submitted" : state === "revise" ? "needs_another_try" : "reviewed";
  return {
    task: {
      id: "t7",
      title: "Map the boycott years",
      body: "Fill in the worksheet from class, or draw your own map.\n\n1. Where were Banū Hāshim during the boycott?\n2. How long did it last?\n3. Write **two** ways the believers showed *patience*.\n\nTake a clear photo of your page and hand it in below.",
      type: "worksheet",
      dueAt: new Date(now.getTime() + 2 * D).toISOString(),
      session: { id: "s7", title: "The boycott of Banū Hāshim" },
      resources: taskResourcesFixture(now),
    },
    chip,
    maySubmit: state === "not_started" || state === "submitted" || state === "revise",
    submission: state === "not_started" ? null : submissionFixture(now, state === "submitted" ? "submitted" : state),
    rubric: state === "revise" || state === "reviewed" ? DEFAULT_RUBRIC : null,
  };
}

const ROSTER_NAMES = ["Maryam Siddiqui", "Yusuf Ahmed", "Hafsa Rahman", "Idris Okafor", "Zaynab Ali", "Bilal Haddad"];

export function rosterFixture(now: Date): RosterEntry[] {
  const statuses: RosterEntry["status"][] = ["IN_REVIEW", "SUBMITTED", "REVIEWED", "RETURNED_FOR_REVISION", "SUBMITTED", "RELEASED"];
  return ROSTER_NAMES.map((name, i) => ({
    id: i === 0 ? "sub-maryam" : `sub-${i}`,
    studentName: name,
    status: statuses[i],
    outcome: statuses[i] === "REVIEWED" ? "COMPLETE" : statuses[i] === "RETURNED_FOR_REVISION" ? "REVISE" : null,
    submittedAt: new Date(now.getTime() - (30 - i * 3) * H).toISOString(),
    fileCount: 1 + (i % 2),
    score: statuses[i] === "REVIEWED" ? 3 : null,
  }));
}

export function queueFixture(now: Date, staff: boolean): QueueData {
  const t = (taskId: string, title: string, className: string, teacher: string, teacherKey: string, unreviewed: number, ready: number, hoursAgo: number | null) => ({
    taskId, title, className, classStartsAt: null, cohort: "beyond-chronology-2026", teacher, teacherKey, unreviewed, ready, oldestUnreviewedAt: hoursAgo == null ? null : new Date(now.getTime() - hoursAgo * H).toISOString(),
  });
  const tasks = [
    t("t7", "Map the boycott years", "The boycott of Banū Hāshim", "Ustadh Kareem", "kareem", 4, 2, 30),
    t("t6b", "Notes: who were the first believers?", "The first believers", "Ustadh Kareem", "kareem", 2, 0, 90),
    t("t6", "Draw the route to Abyssinia", "Hijrah to Abyssinia", "Ustadha Sara", "sara", 7, 1, 120),
    t("t5", "Reflection on the first revelation", "The first revelation", "Ustadha Sara", "sara", 0, 3, null),
  ].filter((x) => staff || x.teacherKey === "kareem");
  const teachers = ["sara", "kareem"].map((key) => {
    const own = tasks.filter((x) => x.teacherKey === key);
    return {
      key,
      name: own[0]?.teacher ?? key,
      unreviewed: own.reduce((n, x) => n + x.unreviewed, 0),
      ready: own.reduce((n, x) => n + x.ready, 0),
      oldestUnreviewedAt: own.map((x) => x.oldestUnreviewedAt).filter((v): v is string => Boolean(v)).sort()[0] ?? null,
    };
  });
  const oldest = tasks.map((x) => x.oldestUnreviewedAt).filter((v): v is string => Boolean(v)).sort()[0] ?? null;
  return {
    tasks: tasks.sort((a, b) => (a.oldestUnreviewedAt ?? "9").localeCompare(b.oldestUnreviewedAt ?? "9")),
    teachers: staff ? teachers : [],
    cohorts: ["beyond-chronology-2026"],
    totals: { unreviewed: tasks.reduce((n, x) => n + x.unreviewed, 0), ready: tasks.reduce((n, x) => n + x.ready, 0), oldestUnreviewedAt: oldest },
  };
}

/** The rubric library (custom rubric editor): the built-in default plus three
 * fictional templates, one made by another teacher (read-only here). */
export function rubricLibraryFixture(now: Date): RubricSummary[] {
  const at = (days: number) => new Date(now.getTime() - days * D).toISOString();
  return [
    { id: BUILT_IN_RUBRIC_ID, name: BUILT_IN_RUBRIC_NAME, levels: DEFAULT_RUBRIC, builtIn: true, canEdit: false, taskCount: 0, scoreCount: 0, updatedAt: null },
    {
      id: "written",
      name: "Written reflection",
      levels: [
        { level: 1, label: "Emerging", descriptor: "Retells events from the lesson with little reflection; key ideas are missing or inaccurate." },
        { level: 2, label: "Developing", descriptor: "Identifies the main ideas with some accuracy; reflection is brief and not yet supported by evidence from the sīrah." },
        { level: 3, label: "Secure", descriptor: "Explains the main ideas accurately and reflects on their meaning, using at least one example from the lesson." },
        { level: 4, label: "Exceeding", descriptor: "Analyses events with insight, links them to other episodes or to daily practice, and supports each point with evidence." },
      ],
      builtIn: false,
      canEdit: true,
      taskCount: 3,
      scoreCount: 12,
      updatedAt: at(4),
    },
    {
      id: "maps",
      name: "Maps and diagrams",
      levels: [
        { level: 1, label: "Incomplete", descriptor: "Key places or routes are missing, or labels are absent or inaccurate." },
        { level: 2, label: "Accurate", descriptor: "Places and routes are correct and clearly labelled, with little explanation of their significance." },
        { level: 3, label: "Insightful", descriptor: "Accurate and clearly labelled, with notes explaining why each location matters to the narrative." },
      ],
      builtIn: false,
      canEdit: true,
      taskCount: 1,
      scoreCount: 0,
      updatedAt: at(1),
    },
    {
      id: "recall",
      name: "Recall and sequencing",
      levels: [
        { level: 1, label: "Not yet", descriptor: "Few events recalled; the order is largely incorrect." },
        { level: 2, label: "Partial", descriptor: "Some events recalled in roughly the right order, with notable gaps." },
        { level: 3, label: "Mostly secure", descriptor: "Most events recalled in the correct order, with minor slips in names or dates." },
        { level: 4, label: "Secure", descriptor: "All key events recalled in the correct order with accurate names and dates." },
        { level: 5, label: "Mastery", descriptor: "Secure recall, and can explain how each event led to the next." },
      ],
      builtIn: false,
      canEdit: false,
      taskCount: 2,
      scoreCount: 7,
      updatedAt: at(9),
    },
  ];
}
