import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getSirahWorkspaceAccess } from "@/lib/auth/sirah-workspace";
import { classroomClock } from "@/components/indigo/classroom/clock";
import { AppShell } from "@/components/app/app-shell";
import { PreviewTheme } from "@/components/app/preview-theme";
import { StudentTodayView } from "@/components/app/today/student-today";
import { TeacherTodayView } from "@/components/app/today/teacher-today";
import { featureOpen } from "@/lib/app/launch-flags";
import { OpsTodayView } from "@/components/app/today/ops-today";
import { opsFixture, studentFixture, teacherFixture } from "@/lib/today/fixtures";
import { VIEW_LABELS, type AppView } from "@/lib/app/nav";
import { KNOWLEDGE } from "@/lib/mushir/knowledge";
import { visibleDocs } from "@/lib/mushir/audience";
import { topicsFor } from "@/lib/mushir/answer";
import type { MushirEntry } from "@/components/mushir/mushir";
import { previewAsk } from "./scenario";
import { PreviewMushir } from "./preview-client";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Mushir (design preview) | The Global Awakening" };

/* DESIGN PREVIEW of Mushir, the help guide, over sample Today data. Served in
 * development, and in production only to the Super Admin. Answers come from
 * Mushir's real pipeline (knowledge base, role filter, retrieval, deen
 * guardrail, caps); only the model is a local stand-in (no network, no key).
 *   ?as=student|teacher|super_admin|manager|community_lead
 *   &screen=closed|open|answer|guided|deferral|limit|unknown|sending|failed
 *   &llm=0        guided-only mode (MUSHIR_ENABLED off)
 *   &theme=light|dark */

const VIEWS = Object.keys(VIEW_LABELS) as AppView[];
const SCREENS = ["closed", "open", "answer", "guided", "deferral", "limit", "unknown", "sending", "failed"] as const;
type Screen = (typeof SCREENS)[number];

const QUESTIONS: Partial<Record<AppView, Record<string, string>>> = {
  student: { answer: "How do I join my class on Zoom?", limit: "Where can I watch the class I missed?", topic: "student-hand-in" },
  teacher: { answer: "How do I return marked work to my students?", limit: "How do I start my class?", topic: "teacher-start-class" },
};
const STAFF_Q = { answer: "How do I post a notice for my cohort?", limit: "How do I schedule a live class?", topic: "staff-live-classes" };

export default async function MushirPreviewPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  if (process.env.NODE_ENV === "production" && (await getSirahWorkspaceAccess())?.role !== "SUPER_ADMIN") notFound();
  const p = await searchParams;
  const view = VIEWS.find((v) => v === p.as) ?? "student";
  const screen: Screen = SCREENS.find((s) => s === p.screen) ?? "open";
  const llm = p.llm !== "0";
  const views: AppView[] = [view];
  const q = QUESTIONS[view] ?? STAFF_Q;
  const docs = visibleDocs(KNOWLEDGE, views);
  const topics = topicsFor(docs);
  const firstName = view === "student" ? "Maryam" : view === "teacher" ? "Ustadh Bilal" : "Sumayyah";

  const user = (id: string, text: string, extra: Partial<Extract<MushirEntry, { role: "user" }>> = {}): MushirEntry => ({ id, role: "user", text, status: "sent", ...extra });
  const reply = async (id: string, body: { question?: string; topicId?: string }, opts = { llm, capped: false }): Promise<MushirEntry> => {
    const r = await previewAsk(views, body, opts);
    return { id, role: "assistant", text: r.reply, mode: r.mode, sources: r.sources, links: r.links, suggestions: r.suggestions };
  };

  let entries: MushirEntry[] = [];
  if (screen === "answer") entries = [user("u1", q.answer), await reply("a1", { question: q.answer })];
  else if (screen === "guided") {
    const chip = topics.find((t) => t.id === q.topic) ?? topics[0];
    entries = [user("u1", chip.label, { topicId: chip.id }), await reply("a1", { topicId: chip.id })];
  } else if (screen === "deferral") {
    const text = "Is it permissible to combine my prayers when I'm travelling for work?";
    entries = [user("u1", text), await reply("a1", { question: text })];
  } else if (screen === "limit") entries = [user("u1", q.limit), await reply("a1", { question: q.limit }, { llm: true, capped: true })];
  else if (screen === "unknown") {
    const text = "Can you recommend a good laptop for the course?";
    entries = [user("u1", text), await reply("a1", { question: text })];
  } else if (screen === "sending") entries = [user("u1", q.answer, { status: "sending" })];
  else if (screen === "failed") entries = [user("u1", q.answer, { status: "failed", error: "Mushir couldn't answer just now." })];

  const clock = classroomClock("Europe/London");
  const now = new Date();
  const date = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: clock.timeZone }).format(now);
  const content =
    view === "student" ? (
      <StudentTodayView date={date} data={studentFixture(now, clock)} />
    ) : view === "teacher" ? (
      <TeacherTodayView date={date} data={teacherFixture(now, clock)} review={featureOpen("review", ["teacher"])} />
    ) : (
      <OpsTodayView date={date} data={opsFixture(now, clock, VIEW_LABELS[view])} />
    );

  return (
    <AppShell viewer={{ name: firstName, email: "", views, defaultView: view, earnings: false }} activeId="today" base="/preview/mushir" forcedView={view} mushir={false}>
      <PreviewTheme theme={p.theme === "light" || p.theme === "dark" ? p.theme : null} />
      <p role="note" className="mb-6 inline-flex items-center gap-2 rounded-full border border-border bg-muted px-4 py-1.5 text-sm font-semibold text-muted-foreground">
        Design preview · sample data · Mushir {llm ? "" : "(guided only) "}· {VIEW_LABELS[view]}
      </p>
      {content}
      <PreviewMushir
        key={`${view}-${screen}-${llm}`}
        view={view}
        config={{ llm, firstName, topics }}
        entries={entries}
        open={screen !== "closed"}
        llm={llm}
        capped={screen === "limit"}
        send={screen === "failed" ? "fail" : screen === "sending" ? "hang" : undefined}
      />
    </AppShell>
  );
}
