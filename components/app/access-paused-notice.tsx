import Link from "next/link";
import { HourglassIcon, LockIcon, PauseCircleIcon, ReceiptTextIcon } from "lucide-react";
import type { AccessPaused } from "@/lib/sirah/access-paused";
import { FEES_HREF } from "@/lib/today/fees";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";

/* Shown on Today, Classes and the Classroom when the access check says no.
 * Display only: it says why the classroom is closed and links to the screen
 * that fixes it (My account -> Payments for anything owed). It never opens
 * anything; lib/sirah/access-paused.ts picks the reason. */

type Copy = {
  badge: { label: string; tone: "warning" | "neutral" } | null;
  icon: "pause" | "hourglass" | "lock" | "receipt";
  title: string;
  body: string;
  action: { label: string; href: string; primary: boolean } | null;
};

const ACCOUNT = { label: "Go to My account", href: "/dashboard", primary: false };

/** The words and link for a reason; exported for tests. */
export function accessPausedCopy(paused: AccessPaused | null): Copy {
  switch (paused?.reason) {
    case "LAPSED": {
      const fee = paused.month ? `Your ${paused.month} fee` : "This month's fee";
      const amount = paused.amount ? ` (${paused.amount})` : "";
      const why = paused.rejected
        ? `${fee}${amount} is still pending: your last receipt could not be verified, so please send it again.`
        : paused.failed
          ? `${fee}${amount} is still pending: the last payment did not go through.`
          : `${fee}${amount} is pending.`;
      return {
        badge: { label: "Access paused", tone: "warning" },
        icon: "pause",
        title: `${fee} is pending`,
        body: `${why} Your live classes and recordings are paused until it is paid. Access resumes as soon as your payment is verified.`,
        action: { label: "Pay now", href: FEES_HREF, primary: true },
      };
    }
    case "VERIFYING":
      return {
        badge: { label: "Pending verification", tone: "warning" },
        icon: "hourglass",
        title: paused.month ? `We have received your receipt for ${paused.month}` : "We have received your payment receipt",
        body: `The TGA team is verifying it now. ${paused.first ? "Your classroom opens" : "Your classes and recordings open again"} as soon as it is confirmed. You don't need to pay again.`,
        action: { label: "View my submission", href: FEES_HREF, primary: false },
      };
    case "PROCESSING":
      return {
        badge: { label: "Processing", tone: "warning" },
        icon: "hourglass",
        title: "Your payment is being processed",
        body: "Your classroom opens as soon as the payment is confirmed. You don't need to pay again.",
        action: { label: "View payments", href: FEES_HREF, primary: false },
      };
    case "FIRST_PAYMENT":
      return {
        badge: null,
        icon: "receipt",
        title: "Complete your payment to unlock the classroom",
        body: paused.rejected
          ? "Your payment receipt could not be verified. Please send it again: live classes and recordings open once your payment is verified."
          : paused.failed
            ? "Your payment did not go through. Live classes and recordings open once your first payment is made and confirmed."
            : "Your registration is saved. Live classes and recordings open once your first payment is made and verified.",
        action: { label: "Complete payment", href: FEES_HREF, primary: true },
      };
    case "UNDER_REVIEW":
      return {
        badge: { label: "Under review", tone: "neutral" },
        icon: "hourglass",
        title: "Your scholarship application is being reviewed",
        body: "Your classroom opens once the TGA team has approved it. We will email you when it does.",
        action: ACCOUNT,
      };
    case "CANCELLED":
      return {
        badge: null,
        icon: "lock",
        title: "Your Sīrah enrolment has been cancelled",
        body: "The classroom is closed on this account. If you think this is a mistake, My account shows how to reach the TGA team.",
        action: ACCOUNT,
      };
    case "REFUNDED":
      return {
        badge: null,
        icon: "lock",
        title: "This enrolment was refunded",
        body: "The classroom is closed on this account. My account shows your enrolment and payments.",
        action: ACCOUNT,
      };
    case "ENDED":
      return {
        badge: null,
        icon: "lock",
        title: "This Sīrah programme has ended",
        body: "Live classes for your programme have finished, so the classroom is now closed.",
        action: ACCOUNT,
      };
    case "NO_ORDER":
      return {
        badge: null,
        icon: "lock",
        title: "We couldn't find a Sīrah enrolment on this account",
        body: "If you registered with a different email address, sign in with that one. Otherwise, you can register for the Sīrah programme.",
        action: { label: "Register for the Sīrah", href: "/seerah/register", primary: true },
      };
    default:
      return {
        badge: null,
        icon: "lock",
        title: "Your classroom isn't open on this account right now",
        body: "My account shows your enrolment and payments, and how to reach the TGA team if anything looks wrong.",
        action: ACCOUNT,
      };
  }
}

const ICONS = { pause: PauseCircleIcon, hourglass: HourglassIcon, lock: LockIcon, receipt: ReceiptTextIcon };

export function AccessPausedNotice({ paused, className }: { paused: AccessPaused | null; className?: string }) {
  const copy = accessPausedCopy(paused);
  const Icon = ICONS[copy.icon];
  return (
    <Card className={className} data-access-paused={paused?.reason ?? "UNKNOWN"}>
      <div className="flex flex-col gap-3">
        {copy.badge ? (
          <Badge tone={copy.badge.tone} className="self-start">
            {copy.badge.label}
          </Badge>
        ) : null}
        <h2 className="flex items-start gap-2 font-display text-2xl leading-snug font-semibold tracking-[-0.01em] text-balance">
          <Icon className="mt-1 size-6 shrink-0 text-primary" aria-hidden="true" />
          {copy.title}
        </h2>
        <p className="max-w-prose text-base text-muted-foreground">{copy.body}</p>
        {copy.action ? (
          <Button asChild variant={copy.action.primary ? "default" : "secondary"} className="min-h-11 self-start">
            <Link href={copy.action.href}>{copy.action.label}</Link>
          </Button>
        ) : null}
      </div>
    </Card>
  );
}
