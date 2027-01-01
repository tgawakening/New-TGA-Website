"use client";
import { paymentLinkSentThisMonth } from "@/lib/sirah/payment-link";
import styles from "./admin-students.module.css";

type LinkStudent = {
  paymentLink: { href: string | null } | null;
  paymentLinkSentAt: Date | string | null;
  paymentLinkSentBy: string | null;
};
const day = (value: Date | string) => new Date(value).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
const sentTitle = (student: LinkStudent) =>
  `Sent ${new Date(student.paymentLinkSentAt!).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}${student.paymentLinkSentBy ? ` by ${student.paymentLinkSentBy}` : ""}`;

/** "Send payment link (WhatsApp)" and who was last sent one. A real link, so
 * the browser opens WhatsApp itself (Web on a computer, the app on a phone)
 * and no pop-up blocker stops it; the click is recorded alongside. */
export function PaymentLinkCell({ student, monthStart, canSend, onSend, full = false }: {
  student: LinkStudent;
  monthStart: Date | string;
  canSend: boolean;
  onSend: () => void;
  /** Details view: spell out who and when instead of leaving it to hover. */
  full?: boolean;
}) {
  const { paymentLink: link, paymentLinkSentAt: sentAt } = student;
  const current = paymentLinkSentThisMonth(sentAt, monthStart);
  return (
    <div className={styles.paymentLink}>
      {sentAt ? (
        <span className={current ? styles.linkSent : styles.linkSentEarlier} title={sentTitle(student)}>
          {full ? `${current ? "✓ " : "Last fee month: "}${sentTitle(student)}` : current ? `✓ Link sent ${day(sentAt)}` : `Last sent ${day(sentAt)}`}
        </span>
      ) : full && link ? <span className={styles.linkSentEarlier}>Not sent yet</span> : null}
      {canSend && link && (link.href ? (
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
      ) : <span className={styles.linkSentEarlier}>No valid WhatsApp number</span>)}
    </div>
  );
}
