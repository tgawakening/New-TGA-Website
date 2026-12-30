"use client";

import { useState } from "react";
import {
  SIRAH_LEFT_CHOICES,
  SIRAH_LEFT_LABELS,
  SIRAH_STILL_CONTINUING,
  sirahClosedStatus,
  sirahHasEnded,
  sirahHasLeft,
  type SirahLeftOrder,
  type SirahLeftChoice,
} from "@/lib/sirah/left-students";
import styles from "./admin-students.module.css";

type LeftOrder = Pick<SirahLeftOrder, "leftType" | "leftReason" | "method" | "paymentState">;

/** Under the course access pill once payments were stopped: a "Left" label and
 * why, or that a failed card is the reason they are locked out, and staff's
 * written reason. Nothing for a student who only has no future payments. */
export function LeftSummary({ order, now }: { order: SirahLeftOrder; now: Date | string }) {
  const left = sirahHasLeft(order, now);
  if (!left && !sirahHasEnded(order, now)) return null;
  const status = sirahClosedStatus(order);
  return (
    <>
      {left && <p><span className="ga-admin-status is-neutral">Left</span></p>}
      <p>{status === "NOT_MARKED" ? "Reason not set" : SIRAH_LEFT_LABELS[status]}</p>
      {order.leftReason && <p>{order.leftReason}</p>}
    </>
  );
}

/** The type and written reason; the reason is optional once a type is chosen.
 * An unconfirmed card failure is only the empty option's label, so it is never
 * saved unless staff choose a type. */
export function LeftReasonForm({
  order,
  busy,
  disabled,
  onSave,
}: {
  order: LeftOrder;
  busy: boolean;
  disabled: boolean;
  onSave: (reason: string, leftType: SirahLeftChoice | null) => void;
}) {
  const [leftType, setLeftType] = useState(order.leftType ?? "");
  return (
    <form
      className={styles.form}
      onSubmit={(event) => {
        event.preventDefault();
        const values = new FormData(event.currentTarget);
        onSave(
          String(values.get("leftReason") || "").trim(),
          SIRAH_LEFT_CHOICES.find((type) => type === leftType) ?? null,
        );
      }}
    >
      <fieldset disabled={disabled}>
        <legend className="sr-only">Reason for leaving</legend>
        <label>
          Type
          <select name="leftType" value={leftType} onChange={(event) => setLeftType(event.target.value)}>
            <option value="">{SIRAH_LEFT_LABELS[sirahClosedStatus({ ...order, leftType: null, leftReason: null })]}</option>
            {SIRAH_LEFT_CHOICES.map((type) => (
              <option key={type} value={type}>
                {SIRAH_LEFT_LABELS[type]}
              </option>
            ))}
          </select>
        </label>
        <label>
          {leftType === SIRAH_STILL_CONTINUING
            ? "Note (optional)"
            : leftType
              ? "Why did this student leave? (optional)"
              : "Why did this student leave?"}
          <textarea
            name="leftReason"
            required={!leftType}
            minLength={3}
            maxLength={500}
            rows={3}
            defaultValue={order.leftReason ?? ""}
          />
        </label>
        <button type="submit" className="ga-admin-primary-btn">
          {busy ? "Saving…" : "Save"}
        </button>
      </fieldset>
    </form>
  );
}
