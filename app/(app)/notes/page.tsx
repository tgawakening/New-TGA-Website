import type { Metadata } from "next";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/app/app-shell";
import { SessionSkeleton } from "@/components/classwork/skeletons";
import { MyNotes } from "@/components/notes/my-notes";
import { classworkShell } from "@/lib/classwork/shell";
import { myNotes } from "@/lib/notes/notes";
import { viewerTimeZone } from "@/lib/time/viewer-zone.server";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "My notes | The Global Awakening" };

/* The signed-in student's own class notes; the id comes from the session only. */
export default async function MyNotesPage() {
  const shell = await classworkShell("student");
  if (!shell?.userId) redirect("/login?next=/notes");
  return (
    <AppShell viewer={shell.viewer} activeId="notes" forcedView="student">
      <Suspense fallback={<SessionSkeleton />}>
        <Content userId={shell.userId} />
      </Suspense>
    </AppShell>
  );
}

async function Content({ userId }: { userId: string }) {
  const [notes, timeZone] = await Promise.all([myNotes(userId), viewerTimeZone()]);
  return <MyNotes notes={notes} timeZone={timeZone ?? undefined} />;
}
