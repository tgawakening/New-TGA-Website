import { ClipboardCheckIcon, MessagesSquareIcon, UsersRoundIcon } from "lucide-react";
import type { TeacherToday } from "@/lib/today/types";
import { Card } from "@/components/ui/card";
import { SessionCard } from "../session-card";
import { EmptyState } from "../empty-state";
import { SectionTitle, StatTile, TodayHeader } from "./parts";

/** `review`: whether Review is open to this viewer (lib/app/launch-flags
 * featureOpen("review")). While it is Coming soon, the "To review" tile is hidden. */
export function TeacherTodayView({ data, date, review }: { data: TeacherToday; date: string; review: boolean }) {
  const count = data.classesToday.length;
  return (
    <div>
      <TodayHeader
        date={date}
        name={data.firstName}
        intro={count ? `You are teaching ${count === 1 ? "one class" : `${count} classes`} today.` : "No classes on your timetable today."}
      />

      <div className="mb-8 grid gap-4 sm:grid-cols-3">
        {review && (
          <StatTile
            label="To review"
            value={data.recentSubmissions}
            hint={data.recentSubmissions ? "Handed in over the last 7 days" : "Nothing new handed in this week"}
            href="/review"
            icon={<ClipboardCheckIcon aria-hidden="true" />}
          />
        )}
        {data.unreadMessages !== null && (
          <StatTile
            label="The Majlis"
            value={data.unreadMessages}
            hint={data.unreadMessages ? "Unread in your class conversations" : "No unread messages"}
            href="/seerah/classroom/teaching/messages"
            icon={<MessagesSquareIcon aria-hidden="true" />}
          />
        )}
        <StatTile
          label="Your cohorts"
          value={data.cohorts}
          hint={data.cohorts === 1 ? "Group you teach" : "Groups you teach"}
          icon={<UsersRoundIcon aria-hidden="true" />}
        />
      </div>

      <section aria-labelledby="classes-today">
        <SectionTitle id="classes-today" action={{ label: "All sessions", href: "/seerah/classroom/teaching" }}>
          Classes today
        </SectionTitle>
        {count ? (
          <ul className="flex flex-col gap-3">
            {data.classesToday.map((session) => (
              <SessionCard key={session.id} session={session} variant="row" actionLabel={session.phase === "live" ? "Go to class" : "Open"} />
            ))}
          </ul>
        ) : (
          <Card>
            <EmptyState
              illustration="calendar"
              title={data.nextClass ? `A quiet day. Your next class is ${data.nextClass.when}.` : "A quiet day. No upcoming classes are scheduled yet."}
              action={{ label: "Open your sessions", href: "/seerah/classroom/teaching" }}
            />
          </Card>
        )}
      </section>
    </div>
  );
}
