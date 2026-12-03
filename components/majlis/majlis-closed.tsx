import { EmptyState } from "@/components/app/empty-state";

/** Shown instead of the Majlis to a signed-in account that is not a member, or is banned. */
export function MajlisClosed({ banned }: { banned: boolean }) {
  return (
    <div className="mx-auto flex max-w-lg flex-col items-center gap-2 px-4 py-16 text-center">
      <h1 className="text-2xl font-semibold">The Majlis</h1>
      <EmptyState
        illustration="conversation"
        title={banned ? "Your access to the Majlis has been paused by a moderator. Your classes and account are not affected." : "The Majlis opens once your enrolment is confirmed. It is the community space for students, teachers and the team."}
        action={{ label: "Back to Today", href: "/today" }}
      />
    </div>
  );
}
