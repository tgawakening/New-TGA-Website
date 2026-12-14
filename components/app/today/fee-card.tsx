import Link from "next/link";
import { CircleCheckIcon, HourglassIcon, ReceiptTextIcon } from "lucide-react";
import { FEES_HREF, type StudentFee } from "@/lib/today/fees";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";

/* "Your monthly fee" for students who pay by receipt. A summary only: the
 * receipt is uploaded on My account -> Payments (the existing "Pay this month"
 * card and evidence endpoint), and only staff approval records a payment. */
export function FeeCard({ fee }: { fee: StudentFee }) {
  return (
    <Card className="h-full">
      <h2 id="fee-title" className="flex items-center gap-2 text-sm font-semibold text-muted-foreground">
        <ReceiptTextIcon className="size-4 text-primary" aria-hidden="true" />
        Your monthly fee
      </h2>
      {fee.state === "due" ? (
        <>
          <p className="font-display text-2xl leading-snug font-semibold tracking-[-0.01em] text-balance">
            {fee.month} fee: {fee.amount}
            {fee.due ? <span className="text-muted-foreground">, due {fee.due}</span> : null}
          </p>
          {fee.rejected ? (
            <p className="text-base text-muted-foreground">Your last receipt for this month could not be verified. Please send it again.</p>
          ) : (
            <p className="text-base text-muted-foreground">
              {fee.action === "upload"
                ? "Pay to the account shown on My account, then upload your receipt there. The TGA team verifies it."
                : "Your monthly payments are recorded by the TGA team. My account shows where to pay and how to send your receipt."}
            </p>
          )}
          <Button asChild className="mt-auto self-start">
            <Link href={FEES_HREF}>
              <ReceiptTextIcon aria-hidden="true" />
              {fee.action === "upload" ? "Upload payment receipt" : "See how to pay"}
            </Link>
          </Button>
        </>
      ) : fee.state === "pending" ? (
        <>
          <Badge tone="warning" className="self-start">
            <HourglassIcon aria-hidden="true" />
            Pending verification
          </Badge>
          <p className="font-display text-2xl leading-snug font-semibold tracking-[-0.01em] text-balance">Receipt submitted for {fee.month}</p>
          <p className="text-base text-muted-foreground">
            The TGA team checks your {fee.amount} payment and confirms it. You don&rsquo;t need to pay again for this month.
          </p>
        </>
      ) : (
        <>
          <p className="flex items-center gap-2 font-display text-2xl leading-snug font-semibold tracking-[-0.01em] text-balance">
            <CircleCheckIcon className="size-6 shrink-0 text-success" aria-hidden="true" />
            {fee.month ? `Paid through ${fee.month}` : "You're paid up"}
          </p>
          {fee.nextDue ? <p className="text-base text-muted-foreground">Next payment due {fee.nextDue}.</p> : null}
          <Button asChild variant="secondary" className="mt-auto self-start">
            <Link href={FEES_HREF}>View payments</Link>
          </Button>
        </>
      )}
    </Card>
  );
}
