import { notFound, redirect } from "next/navigation";
import { getSessionIdentity } from "@/lib/auth/session";
import { progressScope } from "@/lib/lms/student-progress";
import { StudentProgress } from "@/components/sirah/progress/student-progress";
import { loadShell, ShellPage, TEACHER_FIRST } from "@/components/app/shell-page";
import c from "@/components/indigo/classroom/classroom.module.css";
export const dynamic = "force-dynamic";
export default async function TeacherProgress({ searchParams }: { searchParams: Promise<{ cohort?: string; sort?: string; student?: string; task?: string }> }) {
  if (!await getSessionIdentity()) redirect("/login");
  const scope = await progressScope("teacher");
  if (!scope) notFound();
  return <ShellPage activeId="progress" shell={await loadShell(TEACHER_FIRST)}><div className={c.page} data-stagger><StudentProgress scope={scope} base="/seerah/classroom/teaching/progress" params={await searchParams} /></div></ShellPage>;
}
