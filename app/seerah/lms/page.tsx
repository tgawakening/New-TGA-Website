import Link from "next/link";
import { redirect } from "next/navigation";
import { canAccessSirahWithPlan } from "@/services/sirah-plan-access.service";
import { SIRAH_TITLE } from "@/lib/sirah/catalog";
import { getSirahStudentAccess } from "@/services/sirah-classroom.service";
import { loadShell, ShellPage, STUDENT_FIRST } from "@/components/app/shell-page";
import { PageOpening } from "@/components/indigo/classroom/parts";
import s from "@/components/indigo/classroom/classroom.module.css";

const recordedLessons = [
  "Orientation: How this LMS works",
  "Pre-Islamic Arabia and strategic context",
  "Makkan era resilience and planning",
  "Madinan statecraft and community building",
];

const liveWorkflow = [
  "Weekly live link shared in your dashboard and classroom",
  "Session reminders sent before class",
  "Replay uploaded after the class recording is processed",
];

export default async function SeerahLmsPage() {
  const { user, allowed, order } = await getSirahStudentAccess();
  if (!user) {
    redirect("/login");
  }
  if (!allowed) {
    redirect("/dashboard");
  }

  if (order && await canAccessSirahWithPlan(order)) {
    return (
      <ShellPage activeId="classroom" shell={await loadShell(STUDENT_FIRST)}>
        <div className={s.page} data-stagger>
          <PageOpening eyebrow="12 months · Live online teaching and Q&A" title={SIRAH_TITLE} lede="Your current-batch enrolment is active. The team will provide the confirmed teaching schedule and materials." />
          <div className={s.actionsRow}>
            <Link href={`/seerah/register?order=${order.id}`} className={s.btnTeal}>
              Your enrolment, billing and course invitation
            </Link>
            <Link href="/seerah/classroom" className={s.btnTeal}>
              Open the classroom
            </Link>
            <Link href="/dashboard" className={s.btnGhost}>
              Student dashboard
            </Link>
          </div>
        </div>
      </ShellPage>
    );
  }
  return (
    <ShellPage activeId="classroom" shell={await loadShell(STUDENT_FIRST)}>
      <div className={s.page} data-stagger>
        <PageOpening
          eyebrow="Seerah LMS"
          title={SIRAH_TITLE}
          lede="Your recorded lessons, live class flow, and student community access live here."
          actions={
            <>
              <Link href="/dashboard" className={s.btnGhost}>
                Back to Dashboard
              </Link>
              <Link href={order ? `/seerah/register?order=${order.id}` : "/seerah/register"} className={s.btnTeal} target="_blank">
                Your course registration & invitation
              </Link>
            </>
          }
        />
        <div className={s.grid2}>
          <section className={s.card} aria-labelledby="recorded-lessons">
            <p className={s.tag} id="recorded-lessons">Recorded Lessons</p>
            <ol className={s.chapters}>
              {recordedLessons.map((lesson, index) => (
                <li key={lesson} className={s.chap}>
                  <span className={s.wkn}>Lesson {index + 1}</span>
                  <span className={s.ti}>{lesson}</span>
                  <span className={`${s.st} ${s.stDone}`}>Available</span>
                </li>
              ))}
            </ol>
          </section>
          <section className={s.card} aria-labelledby="weekly-live">
            <p className={s.tag} id="weekly-live">Weekly Live Lessons</p>
            <ul className={s.chapters}>
              {liveWorkflow.map((item) => (
                <li key={item} className={s.chap}>
                  <span className={s.ti}>
                    Live Class Update
                    <small>{item}</small>
                  </span>
                  <span className={`${s.st} ${s.stNext}`}>Active</span>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </div>
    </ShellPage>
  );
}
