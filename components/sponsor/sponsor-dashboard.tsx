import { EyeIcon } from "lucide-react";
import type { SponsoredStudentSummary } from "@/lib/sponsor/dashboard";
import { EmptyState } from "@/components/app/empty-state";
import { SponsoredStudentCard } from "./sponsored-student-card";

/* The sponsor's home: the students they sponsor, read-only. */

export function SponsorDashboard({ firstName, students, basePath }: { firstName: string; students: SponsoredStudentSummary[]; basePath: string }) {
  return (
    <div className="flex flex-col gap-6 text-lg">
      <div>
        <h1 className="text-[2.25rem] leading-[1.05] font-semibold tracking-[-0.02em] text-balance sm:text-[3.25rem]">As-salāmu ʿalaykum, {firstName}</h1>
        <p className="text-base text-muted-foreground">
          {students.length
            ? `You sponsor ${students.length} ${students.length === 1 ? "student" : "students"}. Here is how they are getting on.`
            : "Thank you for supporting a student's learning."}
        </p>
      </div>
      {students.length ? (
        <ul className="grid gap-4 md:grid-cols-2">
          {students.map((s) => (
            <li key={s.id}>
              <SponsoredStudentCard student={s} href={`${basePath}/students/${s.id}`} />
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState illustration="family" title="Once the team links you to the students you sponsor, their progress will appear here." />
      )}
      <p className="flex items-start gap-2 rounded-lg border border-border bg-card p-4 text-sm text-muted-foreground">
        <EyeIcon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        This view is read-only. Your students can see on their account that their sponsor can view their progress and the work they hand in. You see feedback only once their teacher has returned it to them.
      </p>
    </div>
  );
}
