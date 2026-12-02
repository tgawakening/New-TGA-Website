import Link from "next/link";
import { AlertCircleIcon, BadgeCheckIcon, HourglassIcon, MessagesSquareIcon, UsersRoundIcon } from "lucide-react";
import type { OpsToday, RegistrationItem } from "@/lib/today/types";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { SessionCard } from "../session-card";
import { EmptyState } from "../empty-state";
import { SectionTitle, StatTile, TodayHeader } from "./parts";

const STATE_TONE: Record<RegistrationItem["state"], "success" | "neutral" | "warning" | "outline"> = {
  paid: "success",
  pending: "neutral",
  review: "warning",
  other: "outline",
};

export function OpsTodayView({ data, date }: { data: OpsToday; date: string }) {
  const students = data.canSeeStudents;
  const live = data.classesToday.filter((session) => session.phase === "live").length;
  return (
    <div>
      <TodayHeader
        date={date}
        name={data.firstName}
        badge={<Badge tone="brand">{data.roleLabel}</Badge>}
        intro={
          data.counts.needsReview && students
            ? `${data.counts.needsReview} ${data.counts.needsReview === 1 ? "payment needs" : "payments need"} a look today.`
            : "Here is how the Sīrah course looks today."
        }
      />

      <div className="mb-8 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatTile label="Registered" value={data.counts.total} hint="All Sīrah registrations" href={students ? "/admin/sirah" : null} icon={<UsersRoundIcon aria-hidden="true" />} />
        <StatTile label="Paid" value={data.counts.paid} hint="Payment received" href={students ? "/admin/sirah?payment=PAID" : null} icon={<BadgeCheckIcon aria-hidden="true" />} />
        <StatTile label="Pending" value={data.counts.pending} hint="Not yet complete" icon={<HourglassIcon aria-hidden="true" />} />
        <StatTile
          label="Needs attention"
          value={data.counts.needsReview}
          hint="Receipts and checks"
          href={students ? "/admin/sirah/payments" : null}
          icon={<AlertCircleIcon aria-hidden="true" />}
          emphasis={data.counts.needsReview > 0}
        />
      </div>

      <div className="grid gap-6 lg:grid-cols-5">
        <section aria-labelledby="ops-classes" className="lg:col-span-3">
          <SectionTitle id="ops-classes" action={{ label: "Live Classes", href: "/admin/sirah/classroom/live" }}>
            Today&apos;s classes {live > 0 && <span className="sr-only">({live} live now)</span>}
          </SectionTitle>
          {data.classesToday.length ? (
            <ul className="flex flex-col gap-3">
              {data.classesToday.map((session) => (
                <SessionCard key={session.id} session={session} variant="row" actionLabel="Manage" />
              ))}
            </ul>
          ) : (
            <Card>
              <EmptyState illustration="calendar" title="No classes are scheduled for today." action={{ label: "Schedule a class", href: "/admin/sirah/classroom/live" }} />
            </Card>
          )}
        </section>

        <div className="flex flex-col gap-6 lg:col-span-2">
          {data.unreadMessages !== null && (
            <Link
              href="/admin/sirah/messages"
              className="flex items-center gap-4 rounded-lg border border-border bg-card p-5 shadow-card transition-colors duration-150 hover:border-primary"
            >
              <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-brand-soft text-accent-foreground">
                <MessagesSquareIcon className="size-5" aria-hidden="true" />
              </span>
              <span className="flex flex-col">
                <span className="text-base font-semibold">The Majlis</span>
                <span className="text-sm text-muted-foreground">
                  {data.unreadMessages ? `${data.unreadMessages} unread ${data.unreadMessages === 1 ? "message" : "messages"}` : "You are all caught up"}
                </span>
              </span>
            </Link>
          )}

          {data.recentRegistrations !== null && (
            <section aria-labelledby="ops-registrations">
              <SectionTitle id="ops-registrations" action={{ label: "All students", href: "/admin/sirah" }}>
                Recent registrations
              </SectionTitle>
              <Card className="gap-0 py-2 sm:py-2">
                {data.recentRegistrations.length ? (
                  <ul className="divide-y divide-border">
                    {data.recentRegistrations.map((item) => (
                      <li key={item.id} className="flex items-center justify-between gap-3 py-3">
                        <span className="flex min-w-0 flex-col">
                          <span className="truncate text-base font-semibold">{item.name}</span>
                          <span className="truncate text-sm text-muted-foreground">
                            {item.country} · {item.when}
                          </span>
                        </span>
                        <Badge tone={STATE_TONE[item.state]}>{item.stateLabel}</Badge>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <EmptyState compact illustration="people" title="New registrations will appear here." />
                )}
              </Card>
            </section>
          )}

          {!students && (
            <Card>
              <EmptyState
                compact
                illustration="conversation"
                title="Keep students in the loop with resources and notices."
                action={{ label: "Resources and notices", href: "/admin/sirah/classroom/content" }}
              />
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
