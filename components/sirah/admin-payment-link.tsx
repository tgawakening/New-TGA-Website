"use client";
import { useEffect, useRef, useState } from "react";
import { paymentLinkSentThisMonth, paymentLinkText } from "@/lib/sirah/payment-link";
import styles from "./admin-students.module.css";

type LinkStudent = {
  paymentLink: { href: string | null } | null;
  /** "Jan paid" when they have already paid the month the link is for. */
  paymentLinkPaid: string | null;
  paymentLinkSentAt: Date | string | null;
  paymentLinkSentBy: string | null;
};
const day = (value: Date | string) => new Date(value).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
const sentTitle = (student: LinkStudent) =>
  `Sent ${new Date(student.paymentLinkSentAt!).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}${student.paymentLinkSentBy ? ` by ${student.paymentLinkSentBy}` : ""}`;

/** Copies the same message the WhatsApp link carries. Copying is not recorded as
 * sent: only the admin knows whether it was pasted anywhere. */
function CopyMessage({ href }: { href: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  async function copy() {
    clearTimeout(timer.current);
    try {
      await navigator.clipboard.writeText(paymentLinkText(href));
      setState("copied");
    } catch {
      setState("failed");
    }
    timer.current = setTimeout(() => setState("idle"), 3000);
  }
  return (
    <>
      <button type="button" className={`ga-admin-ghost-btn ${styles.sendLink}`} onClick={() => void copy()}>Copy message</button>
      <span role="status" className={state === "copied" ? styles.linkSent : styles.linkSentEarlier}>
        {state === "copied" ? "Copied" : state === "failed" ? "Could not copy. Please try again." : ""}
      </span>
    </>
  );
}

/** "Send payment link (WhatsApp)", "Copy message" and who was last sent one. A real link, so
 * the browser opens WhatsApp itself (Web on a computer, the app on a phone)
 * and no pop-up blocker stops it; the click is recorded alongside. A student
 * who has paid the month gets neither action, only "<Month> paid". */
export function PaymentLinkCell({ student, monthStart, canSend, onSend, full = false }: {
  student: LinkStudent;
  monthStart: Date | string;
  canSend: boolean;
  onSend: () => void;
  /** Details view: spell out who and when instead of leaving it to hover. */
  full?: boolean;
}) {
  const { paymentLink: link, paymentLinkPaid: paidLabel, paymentLinkSentAt: sentAt } = student;
  const current = paymentLinkSentThisMonth(sentAt, monthStart);
  return (
    <div className={styles.paymentLink}>
      {sentAt ? (
        <span className={current ? styles.linkSent : styles.linkSentEarlier} title={sentTitle(student)}>
          {full ? `${current ? "✓ " : "Last fee month: "}${sentTitle(student)}` : current ? `✓ Link sent ${day(sentAt)}` : `Last sent ${day(sentAt)}`}
        </span>
      ) : full && link && !paidLabel ? <span className={styles.linkSentEarlier}>Not sent yet</span> : null}
      {canSend && link && (paidLabel ? <span className={styles.linkSent}>{paidLabel}</span> : link.href ? (
        <>
          <a
            className={`ga-admin-ghost-btn ${styles.sendLink}`}
            href={link.href}
            target="_blank"
            rel="noopener noreferrer"
            onClick={onSend}
            onAuxClick={(event) => { if (event.button === 1) onSend(); }}
          >
            {current ? "Send link again (WhatsApp)" : "Send payment link (WhatsApp)"}
          </a>
          <CopyMessage href={link.href} />
        </>
      ) : <span className={styles.linkSentEarlier}>No valid WhatsApp number</span>)}
    </div>
  );
}
