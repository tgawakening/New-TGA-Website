import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getSirahWorkspaceAccess } from "@/lib/auth/sirah-workspace";
import { AppShell } from "@/components/app/app-shell";
import { PreviewTheme } from "@/components/app/preview-theme";
import { ChatLayout, ConversationList } from "@/components/majlis/chat-layout";
import { ConversationListSkeleton, ConversationSkeleton, DirectorySkeleton, QueueSkeleton, SponsorSkeleton } from "@/components/majlis/skeletons";
import { SponsorDashboard } from "@/components/sponsor/sponsor-dashboard";
import { directoryFixture, emptyConversationFixture, listsFixture, profileFixture, queueFixture, spaceFixture } from "@/lib/majlis/fixtures";
import { sponsorAdminFixture, sponsorStudentFixture, sponsorStudentsFixture } from "@/lib/sponsor/fixtures";
import type { AppView } from "@/lib/app/nav";
import { PreviewConversation, type PreviewSend, PreviewDirectory, PreviewModeration, PreviewProfile, PreviewProfileForm, PreviewSponsorAdmin, PreviewSponsorStudent } from "./preview-clients";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "The Majlis (design preview) | The Global Awakening" };

/* DESIGN PREVIEW with fictional sample data (lib/majlis/fixtures,
 * lib/sponsor/fixtures) and in-memory actions. Served in development, and in
 * production only to the Super Admin. Reads no member data.
 *   ?screen=space[&thread=1]  ?screen=dm  ?screen=list (phone list)
 *   ?screen=empty (a new DM)  ?screen=empty-group
 *   &send=ok|hang|fail|demo (how sending behaves, to show each delivery state)
 *   ?screen=directory  ?screen=profile  ?screen=edit
 *   ?screen=moderation  ?screen=sponsors (admin linking)
 *   ?screen=sponsor  ?screen=sponsor-student[&task=1]
 *   &loading=1 (the skeleton)   &theme=light|dark */

type Params = Promise<Record<string, string | undefined>>;

export default async function MajlisPreview({ searchParams }: { searchParams: Params }) {
  if (process.env.NODE_ENV === "production" && (await getSirahWorkspaceAccess())?.role !== "SUPER_ADMIN") notFound();
  const p = await searchParams;
  const now = new Date();
  const screen = p.screen ?? "space";
  const loading = p.loading === "1";
  const theme = p.theme === "light" || p.theme === "dark" ? p.theme : null;
  const chat = ["space", "dm", "list", "empty", "empty-group"].includes(screen);
  const staff = screen === "moderation" || screen === "sponsors";
  const sponsor = screen === "sponsor" || screen === "sponsor-student";
  const view: AppView = staff ? "super_admin" : sponsor ? "sponsor" : "student";
  const viewer = {
    name: staff ? "Sumayyah (TGA team)" : sponsor ? "Khadijah Morgan" : "Maryam Siddiqui",
    email: "",
    views: (staff ? ["super_admin", "student"] : sponsor ? ["sponsor"] : ["student"]) as AppView[],
    defaultView: view,
    earnings: false,
  };
  const activeId = staff ? (screen === "moderation" ? "moderation" : "sponsors") : sponsor ? "sponsor" : screen === "directory" || screen === "profile" ? "members" : screen === "edit" ? "account" : "majlis";

  let body: React.ReactNode;
  if (chat) {
    const lists = listsFixture(now);
    const fixture = spaceFixture(now, screen === "dm" ? "dm" : "barakah");
    const detail = screen === "empty" ? emptyConversationFixture(now, "dm") : screen === "empty-group" ? emptyConversationFixture(now, "group") : fixture.detail;
    const activeId = screen === "list" ? null : detail.id;
    const list = loading ? <ConversationListSkeleton /> : <ConversationList lists={lists} activeId={activeId} basePath="/preview/majlis" now={now} membersHref="/preview/majlis?screen=directory" newGroupHref={null} classMessagesHref="#" />;
    const send = (["ok", "hang", "fail", "demo"] as const).find((m) => m === p.send) satisfies PreviewSend | undefined;
    body = (
      <ChatLayout showList={screen === "list"} list={list}>
        {loading ? <ConversationSkeleton /> : <PreviewConversation key={detail.id} detail={detail} thread={fixture.thread} openThread={p.thread === "1"} now={now.toISOString()} send={send} />}
      </ChatLayout>
    );
  } else if (screen === "directory") {
    const members = directoryFixture();
    body = loading ? <DirectorySkeleton /> : <PreviewDirectory members={members} fields={[...new Set(members.map((m) => m.field!))].sort()} interests={["seerah", "mental health", "teaching", "history", "arabic", "clinical ethics", "study circles"]} total={members.length} query={{ q: null, field: null, interest: null }} />;
  } else if (screen === "profile") {
    body = (
      <div className="mx-auto max-w-2xl">
        <PreviewProfile member={{ ...directoryFixture()[1], website: "https://example.org", linkedin: "https://linkedin.com/in/example" }} />
      </div>
    );
  } else if (screen === "edit") {
    body = (
      <div className="mx-auto flex max-w-3xl flex-col gap-5">
        <div>
          <h1 className="text-3xl font-semibold">Your profile</h1>
          <p className="text-base text-muted-foreground">How other members see you in the Majlis. You choose who can see it.</p>
        </div>
        <PreviewProfileForm initial={profileFixture()} />
      </div>
    );
  } else if (screen === "moderation") {
    body = loading ? <QueueSkeleton /> : <PreviewModeration data={queueFixture(now)} now={now.toISOString()} />;
  } else if (screen === "sponsors") {
    body = <PreviewSponsorAdmin data={sponsorAdminFixture(now)} />;
  } else if (screen === "sponsor") {
    body = loading ? <SponsorSkeleton /> : <SponsorDashboard firstName="Khadijah" students={sponsorStudentsFixture(now)} basePath="/preview/majlis/sponsor" />;
  } else {
    body = loading ? <SponsorSkeleton /> : <PreviewSponsorStudent data={sponsorStudentFixture(now, p.task === "1")} />;
  }

  return (
    <AppShell viewer={viewer} activeId={activeId} base="/preview/majlis" forcedView={view} layout={chat ? "chat" : "page"} majlisUnread={Number(p.unread) || 0}>
      <PreviewTheme theme={theme} />
      {!chat && (
        <p role="note" className="mb-5 inline-flex rounded-full border border-border bg-muted px-4 py-1.5 text-sm font-semibold text-muted-foreground">
          Design preview · sample data
        </p>
      )}
      {body}
    </AppShell>
  );
}
