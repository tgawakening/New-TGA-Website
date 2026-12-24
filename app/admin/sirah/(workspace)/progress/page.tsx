import { notFound } from "next/navigation";
import { progressScope } from "@/lib/lms/student-progress";
import { currentReviewScope } from "@/lib/lms/submission-reviews";
import { StudentProgress } from "@/components/sirah/progress/student-progress";
export const dynamic = "force-dynamic";
export default async function AdminProgress({ searchParams }: { searchParams: Promise<{ cohort?: string; sort?: string; student?: string; task?: string }> }) {
  const scope = await progressScope("admin");
  if (!scope) notFound();
  return <StudentProgress scope={scope} base="/admin/sirah/progress" params={await searchParams} review={await currentReviewScope()} />;
}
