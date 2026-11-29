import { notFound, redirect } from "next/navigation";
import { getSessionIdentity } from "@/lib/auth/session";
import { progressScope } from "@/lib/lms/student-progress";
import { StudentProgress } from "@/components/sirah/progress/student-progress";
import { ClassroomHeader } from "@/components/indigo/classroom/parts";
import c from "@/components/indigo/classroom/classroom.module.css";
export const dynamic = "force-dynamic";
export default async function TeacherProgress({ searchParams }: { searchParams: Promise<{ cohort?: string; sort?: string; student?: string; task?: string }> }) {
  if (!await getSessionIdentity()) redirect("/login");
  const scope = await progressScope("teacher");
  if (!scope) notFound();
  return <div className={c.page}><ClassroomHeader home="/seerah/classroom/teaching" week={null} percent={null} back={{ href: "/seerah/classroom/teaching", label: "Teaching" }} /><main className={c.wrap}><StudentProgress scope={scope} base="/seerah/classroom/teaching/progress" params={await searchParams} /></main></div>;
}
