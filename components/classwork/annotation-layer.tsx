"use client";

import * as React from "react";
import { XIcon } from "lucide-react";
import type { ReviewAnnotation } from "@/lib/classwork/review";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";

/* The review annotation overlay: absolutely positioned over ONE page of a
 * submitted file (a react-pdf Page, or the image). Everything is stored in
 * normalised 0..1 page coordinates, so marks line up at any zoom and screen
 * size. The original file is never written to.
 *   pin        a numbered comment at a point
 *   highlight  a translucent box dragged out on the page
 *   pen        a freehand stroke (pointer events: mouse, touch, stylus) */

export type AnnotationTool = "none" | "pin" | "highlight" | "pen";
export type AnnotationColor = "gold" | "teal" | "rose";

export type NewAnnotation = {
  page: number;
  type: "pin" | "highlight" | "pen";
  x: number;
  y: number;
  w?: number;
  h?: number;
  path?: [number, number][];
  body?: string;
  color: AnnotationColor;
};

const STROKE: Record<AnnotationColor, string> = { gold: "var(--gold)", teal: "var(--primary)", rose: "var(--destructive)" };
const FILL: Record<AnnotationColor, string> = { gold: "var(--live)", teal: "var(--primary)", rose: "var(--destructive)" };
const colorOf = (value: string | null): AnnotationColor => (value === "teal" || value === "rose" ? value : "gold");
const clamp = (n: number) => Math.min(1, Math.max(0, n));
const round = (n: number) => Math.round(n * 10000) / 10000;

export function AnnotationLayer({
  page,
  annotations,
  numbering,
  tool = "none",
  color = "gold",
  editable = false,
  onCreate,
  onDelete,
}: {
  page: number;
  annotations: ReviewAnnotation[];
  /** Pin number by annotation id, across the whole file. */
  numbering: Map<string, number>;
  tool?: AnnotationTool;
  color?: AnnotationColor;
  editable?: boolean;
  onCreate?: (input: NewAnnotation) => Promise<boolean>;
  onDelete?: (id: string) => void;
}) {
  const box = React.useRef<HTMLDivElement>(null);
  const [drag, setDrag] = React.useState<{ start: [number, number]; end: [number, number] } | null>(null);
  const [stroke, setStroke] = React.useState<[number, number][] | null>(null);
  const [draftPin, setDraftPin] = React.useState<[number, number] | null>(null);
  const [openPin, setOpenPin] = React.useState<string | null>(null);
  const active = editable && tool !== "none";

  const point = (event: React.PointerEvent): [number, number] => {
    const rect = box.current!.getBoundingClientRect();
    return [round(clamp((event.clientX - rect.left) / rect.width)), round(clamp((event.clientY - rect.top) / rect.height))];
  };

  const onPointerDown = (event: React.PointerEvent) => {
    if (!active || event.button !== 0) return;
    event.preventDefault();
    box.current?.setPointerCapture(event.pointerId);
    const p = point(event);
    if (tool === "highlight") setDrag({ start: p, end: p });
    if (tool === "pen") setStroke([p]);
  };
  const onPointerMove = (event: React.PointerEvent) => {
    if (!active) return;
    const p = point(event);
    if (tool === "highlight" && drag) setDrag({ ...drag, end: p });
    if (tool === "pen" && stroke) {
      const last = stroke[stroke.length - 1];
      if (Math.hypot(p[0] - last[0], p[1] - last[1]) > 0.003 && stroke.length < 2000) setStroke([...stroke, p]);
    }
  };
  const onPointerUp = async (event: React.PointerEvent) => {
    if (!active) return;
    const p = point(event);
    if (tool === "pin") setDraftPin(p);
    if (tool === "highlight" && drag) {
      const x = Math.min(drag.start[0], p[0]), y = Math.min(drag.start[1], p[1]);
      const w = Math.abs(p[0] - drag.start[0]), h = Math.abs(p[1] - drag.start[1]);
      setDrag(null);
      if (w > 0.01 && h > 0.005) await onCreate?.({ page, type: "highlight", x, y, w: round(w), h: round(h), color });
    }
    if (tool === "pen" && stroke) {
      const path = stroke.length > 1 ? stroke : null;
      setStroke(null);
      if (path) await onCreate?.({ page, type: "pen", x: path[0][0], y: path[0][1], path, color });
    }
  };

  const pins = annotations.filter((a) => a.type === "pin" || a.type === "text");
  const rect = drag && { x: Math.min(drag.start[0], drag.end[0]), y: Math.min(drag.start[1], drag.end[1]), w: Math.abs(drag.end[0] - drag.start[0]), h: Math.abs(drag.end[1] - drag.start[1]) };

  return (
    <div
      ref={box}
      className={cn("absolute inset-0", active ? "cursor-crosshair touch-none" : "pointer-events-none")}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => {
        setDrag(null);
        setStroke(null);
      }}
      aria-hidden={!pins.length}
    >
      <svg viewBox="0 0 1 1" preserveAspectRatio="none" className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden="true">
        {annotations.map((a) =>
          a.type === "highlight" && a.w != null && a.h != null ? (
            <rect key={a.id} x={a.x} y={a.y} width={a.w} height={a.h} fill={FILL[colorOf(a.color)]} fillOpacity={0.28} stroke={STROKE[colorOf(a.color)]} strokeWidth={1.5} vectorEffect="non-scaling-stroke" rx={0.004} />
          ) : a.type === "pen" && a.path ? (
            <polyline key={a.id} points={a.path.map(([x, y]) => `${x},${y}`).join(" ")} fill="none" stroke={STROKE[colorOf(a.color)]} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
          ) : null,
        )}
        {rect && <rect x={rect.x} y={rect.y} width={rect.w} height={rect.h} fill={FILL[color]} fillOpacity={0.22} stroke={STROKE[color]} strokeDasharray="4 3" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />}
        {stroke && stroke.length > 1 && <polyline points={stroke.map(([x, y]) => `${x},${y}`).join(" ")} fill="none" stroke={STROKE[color]} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />}
      </svg>

      {/* Pins are real buttons (keyboard-reachable), positioned in page percentages. */}
      {pins.map((a) => {
        const n = numbering.get(a.id) ?? 0;
        const open = openPin === a.id;
        return (
          <div key={a.id} className="pointer-events-auto absolute -translate-x-1/2 -translate-y-full" style={{ left: `${a.x * 100}%`, top: `${a.y * 100}%` }}>
            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => setOpenPin(open ? null : a.id)}
              aria-expanded={open}
              className={cn(
                "flex size-8 items-center justify-center rounded-full rounded-bl-none border-2 border-card text-sm font-bold shadow-card transition-transform duration-150 hover:scale-110",
                colorOf(a.color) === "gold" ? "bg-live text-live-foreground" : colorOf(a.color) === "teal" ? "bg-primary text-primary-foreground" : "bg-destructive text-destructive-foreground",
              )}
            >
              {n}
              <span className="sr-only">: comment {n}{a.body ? `, ${a.body}` : ""}</span>
            </button>
            {open && a.body && (
              <div role="note" className="absolute top-9 left-0 z-10 w-60 rounded-lg border border-border bg-popover p-3 text-sm text-popover-foreground shadow-card">
                <p className="whitespace-pre-wrap">{a.body}</p>
                {editable && !a.released && onDelete && (
                  <button type="button" onClick={() => onDelete(a.id)} className="mt-2 text-sm font-semibold text-destructive hover:underline">
                    Remove
                  </button>
                )}
              </div>
            )}
          </div>
        );
      })}

      {draftPin && <PinDraft at={draftPin} onCancel={() => setDraftPin(null)} onSave={async (body) => {
        const ok = (await onCreate?.({ page, type: "pin", x: draftPin[0], y: draftPin[1], body, color })) ?? false;
        if (ok) setDraftPin(null);
        return ok;
      }} />}
    </div>
  );
}

function PinDraft({ at, onCancel, onSave }: { at: [number, number]; onCancel: () => void; onSave: (body: string) => Promise<boolean> }) {
  const [body, setBody] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const field = React.useRef<HTMLTextAreaElement>(null);
  React.useEffect(() => field.current?.focus(), []);
  return (
    <form
      className="pointer-events-auto absolute z-20 w-64 rounded-lg border border-border bg-popover p-3 shadow-card"
      style={{ left: `min(${at[0] * 100}%, calc(100% - 16rem))`, top: `${at[1] * 100}%` }}
      onPointerDown={(e) => e.stopPropagation()}
      onPointerUp={(e) => e.stopPropagation()}
      onSubmit={async (event) => {
        event.preventDefault();
        if (!body.trim()) return;
        setBusy(true);
        if (!(await onSave(body.trim()))) setBusy(false);
      }}
    >
      <label className="text-sm font-semibold" htmlFor="pin-body">
        Comment on this spot
      </label>
      <textarea id="pin-body" ref={field} value={body} onChange={(e) => setBody(e.target.value)} maxLength={2000} rows={3} className="mt-1 w-full rounded-md border border-input bg-background p-2 text-sm" />
      <div className="mt-2 flex justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
          <XIcon aria-hidden="true" /> Cancel
        </Button>
        <Button type="submit" size="sm" disabled={busy || !body.trim()}>
          Add pin
        </Button>
      </div>
    </form>
  );
}
