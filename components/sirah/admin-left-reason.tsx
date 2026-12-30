"use client";

import { useState } from "react";
import {
  SIRAH_LEFT_LABELS,
  SIRAH_LEFT_TYPES,
  sirahLeftGroup,
  type SirahLeftType,
} from "@/lib/sirah/left-students";
import styles from "./admin-students.module.css";

type LeftOrder = {
  leftType: string | null;
  leftReason: string | null;
  method: string | null;
  paymentState: string;
};

/** Under the course access pill of a student who has left: the type (or the
 * unconfirmed card failure) and staff's written reason. */
export function LeftSummary({ order }: { order: LeftOrder }) {
  const group = sirahLeftGroup(order);
  return (
    <>
      {group !== "NOT_MARKED" && <p>{SIRAH_LEFT_LABELS[group]}</p>}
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
  onSave: (reason: string, leftType: SirahLeftType | null) => void;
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
          SIRAH_LEFT_TYPES.find((type) => type === leftType) ?? null,
        );
      }}
    >
      <fieldset disabled={disabled}>
        <legend className="sr-only">Reason for leaving</legend>
        <label>
          Type
          <select name="leftType" value={leftType} onChange={(event) => setLeftType(event.target.value)}>
            <option value="">{SIRAH_LEFT_LABELS[sirahLeftGroup({ ...order, leftType: null })]}</option>
            {SIRAH_LEFT_TYPES.map((type) => (
              <option key={type} value={type}>
                {SIRAH_LEFT_LABELS[type]}
              </option>
            ))}
          </select>
        </label>
        <label>
          {leftType ? "Why did this student leave? (optional)" : "Why did this student leave?"}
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
