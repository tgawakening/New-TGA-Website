import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getSirahWorkspaceAccess } from "@/lib/auth/sirah-workspace";
import { AppShell } from "@/components/app/app-shell";
import { ComingSoon } from "@/components/app/coming-soon";
import type { GatedFeature } from "@/lib/app/launch-flags";
import { LiveClassesView, type LiveSegment } from "@/components/classwork/live-classes-view";
import { SESSION_TABS, type SessionTab } from "@/components/classwork/session-view";
import { ReviewQueue } from "@/components/classwork/review-queue";
import { LiveClassesSkeleton, ReviewQueueSkeleton, ReviewWorkspaceSkeleton, SessionSkeleton } from "@/components/classwork/skeletons";
import { liveFixture, queueFixture, rosterFixture, rubricLibraryFixture, sessionFixture, studentTaskFixture, submissionFixture, taskResourcesFixture } from "@/lib/classwork/fixtures";
import { BUILT_IN_RUBRIC_ID, DEFAULT_COMMENT_BANK, notesTask } from "@/lib/classwork/status";
import { MyNotes } from "@/components/notes/my-notes";
import { PreviewNotesIndex, PreviewReviewWorkspace, PreviewRubricLibrary, PreviewSession, PreviewSessionNotes, PreviewTaskPanel, PreviewThemeSetter, SampleSource } from "./preview-clients";
import { myNotesFixture, notesIndexFixture, sessionNotesFixture, studentNoteFixture } from "@/lib/notes/fixtures";
import { ClassDiscussionPanel } from "@/components/classwork/class-discussion";
import { classDiscussionFixture } from "@/lib/majlis/fixtures";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Classwork (design preview) | The Global Awakening" };

/* DESIGN PREVIEW with fictional sample data (lib/classwork/fixtures) and
 * in-memory actions. Served in development, and in production only to the
 * Super Admin. Reads no student data.
 *   ?screen=classes&view=upcoming|live|recordings[&live=1]
 *   ?screen=session&kind=upcoming|past&tab=overview|task|discussion[&task=...][&group=none]
 *     [&community=1]  (the class discussion row, as staff see it; students see it once the Majlis opens)
 *     [&notes=saved|edit|empty]  (notes beside the recording: saved, saved and open, or none yet)
 *   ?screen=my-notes   (every note of one student)
 *   ?screen=notes[&role=teacher][&student=st1]   ?screen=notes-session[&role=teacher][&student=st1]  (student notes in Review)
 *   &unread=N (the Majlis nav badge)
 *   ?screen=task&state=not_started|submitted|revise|reviewed
 *   ?screen=soon&feature=majlis|members|sponsor   (the students' Coming-soon state)
 *   ?screen=review[&filter=unreviewed][&rubric=<id>][&role=teacher]   ?screen=queue[&role=teacher]
 *   ?screen=rubrics[&edit=new|<id>]   (the rubric library and editor)
 *   &loading=1 (the skeleton)   &theme=light|dark */

type Params = Promise<Record<string, string | undefined>>;

export default async function ClassworkPreview({ searchParams }: { searchParams: Params }) {
  if (process.env.NODE_ENV === "production" && (await getSirahWorkspaceAccess())?.role !== "SUPER_ADMIN") notFound();
  const p = await searchParams;
  const now = new Date();
  const screen = p.screen ?? "classes";
  const staff = screen === "review" || screen === "queue" || screen === "rubrics" || screen === "notes" || screen === "notes-session";
  const theme = p.theme === "light" || p.theme === "dark" ? p.theme : null;
  const loading = p.loading === "1";
  const views = staff ? (["super_admin", "teacher", "student"] as const) : (["student"] as const);
  const viewer = { name: staff ? "Ustadh Kareem" : "Maryam Siddiqui", email: "", views: [...views], defaultView: views[0], earnings: false };

  let body: React.ReactNode;
  if (screen === "classes") {
    const segment = (["upcoming", "live", "recordings"].includes(p.view ?? "") ? p.view : p.live ? "live" : "upcoming") as LiveSegment;
    body = loading ? <LiveClassesSkeleton /> : <LiveClassesView data={liveFixture(now, p.live === "1")} segment={segment} layout={p.layout === "list" ? "list" : "grid"} basePath="/preview/classwork" track={false} />;
  } else if (screen === "session") {
    const tab = (SESSION_TABS.find((t) => t.id === p.tab)?.id ?? "overview") as SessionTab;
    const data = sessionFixture(now, p.kind === "past" ? "past" : "upcoming");
    const state = (["not_started", "submitted", "revise", "reviewed"].includes(p.task ?? "") ? p.task : "not_started") as "not_started";
    body = loading ? <SessionSkeleton /> : (
      <SampleSource>
        <PreviewSession data={data} tab={tab} basePath={`/preview/classwork?screen=session&kind=${p.kind === "past" ? "past" : "upcoming"}`} track={false} community={p.community === "1"} taskPanel={<PreviewTaskPanel data={studentTaskFixture(now, state)} />}
          notes={{ userId: "preview", scopeId: "s7", note: p.notes === "empty" ? null : studentNoteFixture(now), task: notesTask(data.summary.tasks), open: p.notes === "edit" }}
          discussion={<ClassDiscussionPanel data={p.group === "none" ? { state: "none", canStart: p.staff === "1", startHref: "/majlis/new-group?cohort=x" } : classDiscussionFixture(now)} majlisBase="/preview/majlis" />}
        />
      </SampleSource>
    );
  } else if (screen === "my-notes") {
    body = <MyNotes notes={myNotesFixture(now)} />;
  } else if (screen === "notes") {
    const teacher = p.role === "teacher";
    const data = notesIndexFixture(now, !teacher);
    body = loading ? <ReviewQueueSkeleton /> : <PreviewNotesIndex data={data} staff={!teacher} student={p.student ?? null} />;
  } else if (screen === "notes-session") {
    const teacher = p.role === "teacher";
    body = loading ? <ReviewQueueSkeleton /> : <PreviewSessionNotes data={sessionNotesFixture(now, p.student ?? null)} staff={!teacher} studentId={p.student ?? null} />;
  } else if (screen === "soon") {
    const feature = (["majlis", "members", "sponsor", "messages", "review"].includes(p.feature ?? "") ? p.feature : "majlis") as GatedFeature;
    body = <ComingSoon feature={feature} />;
  } else if (screen === "task") {
    const state = (["not_started", "submitted", "revise", "reviewed"].includes(p.state ?? "") ? p.state : "not_started") as "not_started";
    body = loading ? <SessionSkeleton /> : <PreviewTaskPanel data={studentTaskFixture(now, state)} />;
  } else if (screen === "rubrics") {
    body = <PreviewRubricLibrary rubrics={rubricLibraryFixture(now)} initialEdit={p.edit ?? null} />;
  } else if (screen === "review") {
    const library = rubricLibraryFixture(now);
    const chosen = library.find((r) => r.id === p.rubric) ?? library[0];
    const roster = rosterFixture(now);
    const filter = p.filter === "unreviewed" ? "unreviewed" : "all";
    const shown = filter === "unreviewed" ? roster.filter((r) => r.status === "SUBMITTED" || r.status === "IN_REVIEW") : roster;
    body = loading ? <ReviewWorkspaceSkeleton /> : (
      <PreviewReviewWorkspace
        data={{
          basePath: "/preview/classwork",
          queueHref: "/preview/classwork?screen=queue",
          task: { id: "t7", title: "Map the boycott years", body: studentTaskFixture(now, "not_started").task.body, type: "worksheet", dueAt: new Date(now.getTime() + 2 * 86_400_000).toISOString(), session: { id: "s7", title: "The boycott of Banū Hāshim", startsAt: now.toISOString() } },
          resources: taskResourcesFixture(now),
          roster: shown,
          counts: { total: roster.length, unreviewed: 3, ready: 2 },
          filter,
          current: { ...submissionFixture(now, "review"), scoreRubricId: chosen.builtIn ? null : chosen.id },
          rubric: chosen.levels,
          rubricChoice: { currentId: chosen.builtIn ? BUILT_IN_RUBRIC_ID : chosen.id, name: chosen.name, options: library.map(({ id, name, levels }) => ({ id, name, levels })), canChange: p.role !== "teacher-view", manageHref: "/preview/classwork?screen=rubrics" },
          bank: [{ id: "own", body: "Super effort this week!", own: true }, ...DEFAULT_COMMENT_BANK.map((body, i) => ({ id: `d${i}`, body, own: false }))],
        }}
      />
    );
  } else {
    const teacher = p.role === "teacher";
    body = loading ? <ReviewQueueSkeleton /> : <ReviewQueue data={queueFixture(now, !teacher)} staff={!teacher} filters={{ cohort: null, teacher: null }} now={now} basePath="/preview/classwork" rubricsHref="/preview/classwork?screen=rubrics" taskHref={() => "/preview/classwork?screen=review"} />;
  }

  return (
    <AppShell viewer={viewer} activeId={staff ? "review" : screen === "soon" ? (p.feature ?? "majlis") : "live"} base="/preview/classwork" forcedView={staff ? "super_admin" : "student"} majlisUnread={Number(p.unread) || 0}>
      <PreviewThemeSetter theme={theme} />
      <p role="note" className="mb-5 inline-flex rounded-full border border-border bg-muted px-4 py-1.5 text-sm font-semibold text-muted-foreground">
        Design preview · sample data
      </p>
      <div className={staff ? undefined : "text-lg"}>{body}</div>
    </AppShell>
  );
}
