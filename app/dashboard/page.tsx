import { sirahSchemaAvailable } from "@/lib/sirah/readiness";
import { orderCycle } from "@/lib/sirah/billing-cycle";
import { prisma } from "@/lib/prisma";
import { SIRAH_PRICING_VERSION, SIRAH_SLUG } from "@/lib/sirah/catalog";
import { redirect } from "next/navigation";
import StudentDashboard from "@/components/dashboard/student-dashboard";
import { loadShell, ShellPage, STUDENT_FIRST } from "@/components/app/shell-page";
import { getCurrentUser } from "@/lib/auth/session";
import { getCurrentAdmin } from "@/lib/auth/admin-session";
import { hasActiveAdminGrant } from "@/lib/auth/admin-actor";
import { canSeeDashboardAdminLink } from "@/lib/auth/dashboard-admin-link";
import { getPaymentPlanTypeFromSnapshot } from "@/lib/course-payment";
import { hostsForIdentity, lmsSessionsAvailable, studentSchedule } from "@/lib/lms/schedule";
import { lmsContentAvailable, studentContent } from "@/lib/lms/content";
import { recordingsAvailable, studentRecordings, watchPath } from "@/lib/lms/recordings";
import { studentExternalRecordings } from "@/lib/lms/external-recordings";
import { unreadCount } from "@/lib/lms/notifications";
import { INBOX_PATH } from "@/lib/lms/student-phase5";
import { viewerTimeZone } from "@/lib/time/viewer-zone.server";
import { sponsorsOf } from "@/lib/sponsor/policy";
import { featureOpen } from "@/lib/app/launch-flags";
import { TEACHER_ACCOUNT_HREF } from "@/lib/app/nav";
import { resolveTodayViewer } from "@/lib/today/viewer";
import { classroomClock } from "@/components/indigo/classroom/clock";
import { currentCycle, shownDueDate, type CurrentCycle } from "@/lib/sirah/current-cycle";
import { isPaidManualMonthly } from "@/lib/sirah/plan-activation";
import { readFlatAgreedFacts } from "@/services/sirah-bespoke-signals.service";
import { planSnapshot } from "@/services/sirah-payment-plan.service";
import {
  processDueManualSubscriptions,
  reconcileMissingStripeSubscriptions,
} from "@/services/payment.service";

export default async function DashboardPage() {
  const user = await getCurrentUser();
  if (!user) {
    redirect("/login");
  }
  // A teacher's "My account" is the teacher account page. A teacher holds no
  // student view (lib/today/viewer), so a stray or cancelled student order on
  // the account never puts them in the student dashboard.
  const viewer = await resolveTodayViewer();
  if (viewer?.views.includes("teacher") && !viewer.views.includes("student")) {
    redirect(TEACHER_ACCOUNT_HREF);
  }

  await processDueManualSubscriptions();
  await reconcileMissingStripeSubscriptions({ userId: user.id, limit: 10 });
  const refreshedUser = await getCurrentUser();
  if (!refreshedUser) {
    redirect("/login");
  }

  const currentRegistrationIds = new Set(
    refreshedUser.registrations
      .filter(
        (item) =>
          (item.pricingSnapshot as { pricingVersion?: string } | null)
            ?.pricingVersion === SIRAH_PRICING_VERSION,
      )
      .map((item) => item.id),
  );
  const legacyRegistrations = refreshedUser.registrations.filter(
    (item) => !currentRegistrationIds.has(item.id),
  );
  // Read-only: the student's Sīrah bookings, so an unpaid one is visible here.
  const sirahOrders = (await sirahSchemaAvailable())
    ? await prisma.sirahOrder.findMany({
        where: { userId: refreshedUser.id, course: { slug: SIRAH_SLUG }, archivedAt: null },
        select: {
          id: true,
          reference: true,
          plan: true,
          method: true,
          currency: true,
          amountMinor: true,
          paymentState: true,
          enrolmentState: true,
          createdAt: true,
          paidCount: true,
          cancelledAt: true,
          nextBillingAt: true,
          accessEndsAt: true,
          cycleBillingDay: true,
          cycleGraceDay: true,
          cycleFirstDueAt: true,
          registrationId: true,
          providerSubscriptionId: true,
          paymentPlan: { select: { id: true } },
          programmeEnd: true,
          pricingVersion: true,
          refundedMinor: true,
        },
        orderBy: { createdAt: "desc" },
      })
    : [];
  const hasCurrent = sirahOrders.length > 0;
  // "Pay this month": the cycle each enrolled monthly order owes now, decided
  // here on the server from stored state (lib/sirah/current-cycle.ts). The
  // payment endpoints keep their own checks; this only picks the screen.
  const cycleNow = new Date();
  const payThisMonth: CurrentCycle[] = [];
  for (const order of sirahOrders) {
    const cancelled = !!order.cancelledAt;
    const onLedger = !!order.paymentPlan && isPaidManualMonthly(order);
    const ledger = onLedger ? (await planSnapshot(prisma, order.id, cycleNow).catch(() => null))?.periods ?? null : null;
    // A ledger plan that cannot be read shows nothing rather than a wrong "Paid".
    if (onLedger && !ledger) continue;
    const cycle = { cycleBillingDay: order.cycleBillingDay, cycleGraceDay: order.cycleGraceDay, cycleFirstDueAt: order.cycleFirstDueAt };
    const result = currentCycle(
      {
        id: order.id,
        plan: order.plan,
        method: order.method,
        paymentState: order.paymentState,
        enrolmentState: order.enrolmentState,
        paidCount: order.paidCount,
        cancelled,
        hasBillingProfile: !!order.providerSubscriptionId,
        amountMinor: order.amountMinor,
        currency: order.currency,
        nextDueAt: nextDue({ plan: order.plan, paidCount: order.paidCount, cancelled, nextBillingAt: order.nextBillingAt, cycle }),
        accessEndsAt: order.accessEndsAt,
        cycle,
        ledger,
        early: {
          hasPaymentPlan: !!order.paymentPlan,
          refundedMinor: order.refundedMinor,
          archived: false, // archived orders are not listed here
          // Only a flat agreed amount is offered early payment; staff-managed
          // arrangements are not (lib/sirah/standard-monthly.ts).
          ...(await readFlatAgreedFacts(prisma, { id: order.id, userId: refreshedUser.id, pricingVersion: order.pricingVersion })),
          nextBillingAt: order.nextBillingAt,
          programmeEnd: order.programmeEnd,
        },
      },
      cycleNow,
    );
    if (result) payThisMonth.push(result);
  }
  // Registration rows written by the Sīrah confirmation store amounts in minor
  // units, like their order (lib/money-display.ts). Display only.
  const sirahRegistrationIds = new Set(sirahOrders.flatMap((order) => (order.registrationId ? [order.registrationId] : [])));
  const storedInMinor = (item: { id: string; pricingSnapshot: unknown }) =>
    sirahRegistrationIds.has(item.id) ||
    String((item.pricingSnapshot as { pricingVersion?: unknown } | null)?.pricingVersion ?? "").startsWith("sirah-");
  // Tied to the signed-in account; the admin cookie alone is browser-wide.
  const showAdminLink = canSeeDashboardAdminLink(
    refreshedUser,
    (await getCurrentAdmin())?.email,
    refreshedUser.status === "ACTIVE" && (await hasActiveAdminGrant(refreshedUser.id)),
  );
  // Teacher portal link: same host-email rule as the portal and the start route.
  const showTeachingLink =
    refreshedUser.status === "ACTIVE" &&
    (await lmsSessionsAvailable()) &&
    (await hostsForIdentity({ email: refreshedUser.email })).length > 0;
  // Read-only, for the Overview's "Your next live class" card and the top
  // bar's bell: the same paid + active rule the classroom pages use (not
  // allowed -> no sessions and no inbox are read).
  const now = new Date();
  const schedule = (await lmsSessionsAvailable()) ? await studentSchedule(refreshedUser.id, now) : null;
  const next = schedule?.allowed ? schedule.next : null;
  const clock = classroomClock((await viewerTimeZone()) ?? refreshedUser.studentProfile?.timezone);
  const nextLiveClass = next
    ? {
        title: next.title,
        startsAt: next.startsAt.toISOString(),
        when: clock.longDate.format(next.startsAt),
        zone: clock.zoneName,
        live: next.phase === "live",
        joinable: next.joinable,
        joinPath: next.joinPath,
      }
    : null;
  const contentAvailable = !!schedule?.allowed && (await lmsContentAvailable());
  const content = contentAvailable ? await studentContent(refreshedUser.id, now) : null;
  // The newest few resources and notices, for the Resources & notices tile.
  const resourcePreview = content?.allowed
    ? [
        ...content.resources.map((item) => ({ id: item.id, title: item.title, kind: item.kind === "FILE" || item.fileHref ? ("file" as const) : ("link" as const), at: item.publishedAt?.getTime() ?? 0 })),
        ...content.announcements.map((item) => ({ id: item.id, title: item.title, kind: "notice" as const, at: item.publishedAt?.getTime() ?? 0 })),
      ]
        .sort((a, b) => b.at - a.at)
        .slice(0, 3)
        .map(({ id, title, kind }) => ({ id, title, kind }))
    : [];
  const recordings = schedule?.allowed && (await recordingsAvailable()) ? await studentRecordings(refreshedUser.id, now) : [];
  const external = contentAvailable ? await studentExternalRecordings(refreshedUser.id, now) : [];
  // The student's own cohort recordings, newest first (past is sorted newest first).
  const cohortRecordings = schedule?.allowed ? schedule.past.flatMap((session) => {
    const recording = recordings.find((item) => item.sessionId === session.id);
    if (recording) return [{ title: recording.title, href: watchPath(recording.recordingId), external: false }];
    const link = external.find((item) => item.sessionId === session.id && (item.url || item.bunnyVideoId));
    if (link?.bunnyVideoId) return [{ title: link.title, href: `/classes/${encodeURIComponent(session.id)}`, external: false }];
    return link?.url ? [{ title: link.title, href: link.url, external: true }] : [];
  }) : [];
  const latestRecording = cohortRecordings[0] ?? null;
  const recentRecordings = cohortRecordings.slice(0, 3);
  const inbox =
    contentAvailable
      ? { href: INBOX_PATH, unread: await unreadCount(refreshedUser.id) }
      : null;
  const shell = await loadShell(STUDENT_FIRST);
  return (
    <ShellPage activeId="account" shell={shell}>
    <StudentDashboard
      community={!shell || (featureOpen("majlis", shell.viewer.views) && featureOpen("members", shell.viewer.views))}
      nextLiveClass={nextLiveClass}
      latestRecording={latestRecording}
      recentRecordings={recentRecordings}
      resourceCount={content?.allowed ? content.resources.length : null}
      noticeCount={content?.allowed ? content.announcements.length : null}
      resourcePreview={resourcePreview}
      serverNow={now.toISOString()}
      inbox={inbox}
      sponsors={await sponsorsOf(refreshedUser.id)}
      payThisMonth={payThisMonth}
      user={{
        id: refreshedUser.id,
        currentSirahOnly:
          hasCurrent &&
          !legacyRegistrations.some(
            (item) => item.course.slug === "seerah-course",
          ),
        showAdminLink,
        showTeachingLink,
        sirahOrders: sirahOrders.map(
          ({ cycleBillingDay, cycleGraceDay, cycleFirstDueAt, cancelledAt, nextBillingAt, accessEndsAt, ...row }) => {
            // Server-only: which registration row the order wrote and its
            // provider and plan links (not sent to the page).
            const { registrationId, providerSubscriptionId, paymentPlan, programmeEnd, pricingVersion, refundedMinor, ...order } = row;
            void registrationId;
            void providerSubscriptionId;
            void paymentPlan;
            void programmeEnd;
            void pricingVersion;
            void refundedMinor;
            return {
            ...order,
            createdAt: order.createdAt.toISOString(),
            cancelled: !!cancelledAt,
            nextBillingAt: nextDue({ plan: order.plan, paidCount: order.paidCount, cancelled: !!cancelledAt, nextBillingAt, cycle: { cycleBillingDay, cycleGraceDay, cycleFirstDueAt } })?.toISOString() ?? null,
            accessEndsAt: accessEndsAt?.toISOString() ?? null,
            renewalCycle: orderCycle({ cycleBillingDay, cycleGraceDay, cycleFirstDueAt })
              ? { billingDay: cycleBillingDay!, graceDay: cycleGraceDay! }
              : null,
            };
          },
        ),
        fullName: refreshedUser.fullName,
        email: refreshedUser.email,
        phoneCountryCode: refreshedUser.phoneCountryCode,
        phoneNumber: refreshedUser.phoneNumber,
        canManageStripeBilling: refreshedUser.subscriptions.some(
          (item) =>
            item.provider === "STRIPE" &&
            Boolean(item.providerCustomerId) &&
            item.status !== "CANCELED",
        ),
        studentProfile: refreshedUser.studentProfile
          ? {
              countryCode: refreshedUser.studentProfile.countryCode,
              countryName: refreshedUser.studentProfile.countryName,
              timezone: refreshedUser.studentProfile.timezone,
            }
          : null,
        enrollments: refreshedUser.enrollments
          .filter((item) => !currentRegistrationIds.has(item.registrationId))
          .map((item) => ({
            status: item.status,
            activatedAt: item.activatedAt
              ? item.activatedAt.toISOString()
              : null,
            course: {
              slug: item.course.slug,
              title: item.course.title,
            },
          })),
        registrations: legacyRegistrations.map((item) => ({
          id: item.id,
          storedInMinor: storedInMinor(item),
          selectedCurrency: item.selectedCurrency,
          finalAmount: item.finalAmount,
          paymentPlanType: getPaymentPlanTypeFromSnapshot(item.pricingSnapshot),
          status: item.status,
          paymentMethod: item.paymentMethod,
          paymentReference: item.paymentReference,
          createdAt: item.createdAt.toISOString(),
          course: {
            slug: item.course.slug,
            title: item.course.title,
          },
          payment: item.payment
            ? {
                amount: item.payment.amount,
                currency: item.payment.currency,
                status: item.payment.status,
                paidAt: item.payment.paidAt
                  ? item.payment.paidAt.toISOString()
                  : null,
              }
            : null,
        })),
        subscriptions: refreshedUser.subscriptions.map((item) => ({
          status: item.status,
          currentPeriodEnd: item.currentPeriodEnd
            ? item.currentPeriodEnd.toISOString()
            : null,
          cancelAtPeriodEnd: item.cancelAtPeriodEnd,
        })),
      }}
    />
    </ShellPage>
  );
}

/** The next monthly payment date shown to the student (display only).
 * On the cohort cycle the order's own anchor decides it: the billing day
 * after its verified payments (lib/sirah/billing-cycle.ts, the same rule the
 * confirmation uses when it stores nextBillingAt). A stored date written later
 * by a provider sync can drift from that anchor, so it is not used for cycle
 * orders. Orders on the legacy anniversary schedule (no cycle) keep their
 * stored provider date. Shared with the early-payment check. */
const nextDue = shownDueDate;
