"use client";

import * as React from "react";
import Link from "next/link";
import { toast } from "sonner";
import { ArrowLeftIcon, CopyIcon, LockIcon, PencilIcon, PlusIcon, Trash2Icon, XIcon } from "lucide-react";
import type { RubricSummary } from "@/lib/classwork/rubrics";
import { RUBRIC_MAX_LEVELS, RUBRIC_MIN_LEVELS, type RubricInput, type RubricLevels } from "@/lib/classwork/status";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { RubricControl } from "./rubric-control";

/* The rubric library and editor (custom rubrics). Left: every rubric a
 * reviewer can choose, built-in first. Right: the one being edited (or read).
 * Each level is a short name plus a professional descriptor, lowest first.
 * All writes go through `actions`; each is checked on the server. */

type Result<T> = { ok: true; data: T } | { ok: false; error: string };

export type RubricLibraryActions = {
  save: (id: string | null, input: RubricInput) => Promise<Result<{ id: string; rubrics: RubricSummary[] }>>;
  archive: (id: string) => Promise<Result<RubricSummary[]>>;
};

type Draft = { id: string | null; name: string; levels: { key: number; label: string; descriptor: string }[]; locked: boolean };

let keySeed = 0;
const toDraft = (rubric: RubricSummary | null, copy = false): Draft => ({
  id: rubric && !copy && !rubric.builtIn ? rubric.id : null,
  name: rubric ? (copy ? `${rubric.name} (copy)`.slice(0, 80) : rubric.name) : "",
  levels: (rubric?.levels ?? BLANK).map((l) => ({ key: ++keySeed, label: l.label, descriptor: l.descriptor })),
  locked: Boolean(rubric && !copy && rubric.scoreCount > 0),
});

const BLANK: RubricLevels = [
  { level: 1, label: "Beginning", descriptor: "" },
  { level: 2, label: "Developing", descriptor: "" },
  { level: 3, label: "Secure", descriptor: "" },
  { level: 4, label: "Excellent", descriptor: "" },
];

const field = "w-full rounded-md border border-input bg-background px-3 text-base outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/40";

export function RubricLibrary({
  rubrics: initial,
  actions,
  backHref,
  initialEdit = null,
}: {
  rubrics: RubricSummary[];
  actions: RubricLibraryActions;
  backHref: string;
  /** "new", or a rubric id to open in the editor. */
  initialEdit?: string | null;
}) {
  const [rubrics, setRubrics] = React.useState(initial);
  const [selected, setSelected] = React.useState<string | null>(initialEdit === "new" ? null : (initialEdit ?? initial[0]?.id ?? null));
  const [draft, setDraft] = React.useState<Draft | null>(() => {
    if (initialEdit === "new") return toDraft(null);
    const found = initial.find((r) => r.id === initialEdit);
    return found?.canEdit ? toDraft(found) : null;
  });
  const [busy, setBusy] = React.useState(false);
  const [confirming, setConfirming] = React.useState<string | null>(null);
  const editor = React.useRef<HTMLDivElement>(null);

  const open = (next: Draft, id: string | null) => {
    setDraft(next);
    setSelected(id);
    // On a phone the editor sits below the list: bring it into view.
    requestAnimationFrame(() => editor.current?.scrollIntoView({ block: "start", behavior: "smooth" }));
  };
  const shown = rubrics.find((r) => r.id === selected) ?? null;

  const save = async () => {
    if (!draft) return;
    setBusy(true);
    const result = await actions.save(draft.id, { name: draft.name, levels: draft.levels.map(({ label, descriptor }) => ({ label, descriptor })) });
    setBusy(false);
    if (!result.ok) return void toast.error(result.error);
    setRubrics(result.data.rubrics);
    setSelected(result.data.id);
    setDraft(null);
    toast.success(draft.id ? "Rubric saved" : "Rubric added to the library");
  };

  const archive = async (id: string) => {
    setBusy(true);
    const result = await actions.archive(id);
    setBusy(false);
    setConfirming(null);
    if (!result.ok) return void toast.error(result.error);
    setRubrics(result.data);
    if (selected === id) setSelected(result.data[0]?.id ?? null);
    if (draft?.id === id) setDraft(null);
    toast.success("Rubric removed from the library");
  };

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex max-w-2xl flex-col gap-2">
          <Link href={backHref} className="inline-flex min-h-9 w-fit items-center gap-1.5 rounded-sm text-sm font-semibold text-primary hover:underline">
            <ArrowLeftIcon className="size-4" aria-hidden="true" /> Review queue
          </Link>
          <h1 className="text-[2.25rem] leading-[1.05] font-semibold tracking-[-0.02em] text-balance sm:text-[3.25rem]">Rubrics</h1>
          <p className="text-lg text-muted-foreground">Shared with every teacher. Choose one for a task from its review screen; a task without one uses the built-in rubric.</p>
        </div>
        <Button onClick={() => open(toDraft(null), null)} disabled={busy}>
          <PlusIcon aria-hidden="true" /> New rubric
        </Button>
      </header>

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
        <ul aria-label="Rubric library" className="flex flex-col gap-2">
          {rubrics.map((rubric) => {
            const active = rubric.id === (draft ? draft.id : selected);
            return (
              <li key={rubric.id}>
                <button
                  type="button"
                  aria-current={active ? "true" : undefined}
                  onClick={() => {
                    setSelected(rubric.id);
                    setDraft(null);
                  }}
                  className={cn(
                    "flex w-full flex-col gap-2 rounded-lg border p-4 text-left shadow-card transition-colors duration-150",
                    active ? "border-primary bg-accent text-accent-foreground" : "border-border bg-card hover:border-primary/60",
                  )}
                >
                  <span className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold">{rubric.name}</span>
                    {rubric.builtIn ? <Badge tone="outline">Default</Badge> : rubric.canEdit ? null : <Badge tone="neutral">Shared</Badge>}
                  </span>
                  <span className="text-sm text-muted-foreground">
                    {rubric.levels.length} levels
                    {!rubric.builtIn && ` · ${rubric.taskCount === 1 ? "1 task" : `${rubric.taskCount} tasks`}`}
                    {rubric.scoreCount > 0 && ` · ${rubric.scoreCount} scored`}
                  </span>
                  <span className="flex flex-wrap gap-1">
                    {rubric.levels.map((l) => (
                      <span key={l.level} className="rounded-full border border-border bg-background px-2 py-0.5 text-xs text-muted-foreground">
                        {l.label}
                      </span>
                    ))}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>

        <div ref={editor} className="scroll-mt-24">
          {draft ? (
            <Editor draft={draft} setDraft={setDraft} busy={busy} onSave={save} onCancel={() => setDraft(null)} />
          ) : shown ? (
            <Card className="gap-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-xl font-semibold">{shown.name}</h2>
                  <p className="text-sm text-muted-foreground">
                    {shown.builtIn ? "Used by every task that has no rubric chosen. It cannot be edited; duplicate it to make your own." : `${shown.levels.length} levels, lowest first.`}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {shown.canEdit && (
                    <Button size="sm" variant="secondary" disabled={busy} onClick={() => open(toDraft(shown), shown.id)}>
                      <PencilIcon aria-hidden="true" /> Edit
                    </Button>
                  )}
                  <Button size="sm" variant="secondary" disabled={busy} onClick={() => open(toDraft(shown, true), shown.id)}>
                    <CopyIcon aria-hidden="true" /> Duplicate
                  </Button>
                  {shown.canEdit &&
                    (confirming === shown.id ? (
                      <span className="flex items-center gap-1 rounded-full border border-destructive/40 p-1 pl-3 text-sm">
                        Remove it?
                        <Button size="sm" variant="ghost" className="text-destructive" disabled={busy} onClick={() => void archive(shown.id)}>
                          Yes, remove
                        </Button>
                        <Button size="sm" variant="ghost" disabled={busy} onClick={() => setConfirming(null)}>
                          Keep
                        </Button>
                      </span>
                    ) : (
                      <Button size="sm" variant="ghost" disabled={busy} onClick={() => setConfirming(shown.id)}>
                        <Trash2Icon aria-hidden="true" /> Remove
                      </Button>
                    ))}
                </div>
              </div>
              {confirming === shown.id && shown.taskCount > 0 && (
                <p role="note" className="rounded-md bg-warning-soft px-3 py-2 text-sm text-warning">
                  {shown.taskCount === 1 ? "1 task uses" : `${shown.taskCount} tasks use`} this rubric. They will go back to the built-in rubric; scores already given keep their meaning.
                </p>
              )}
              <ol className="flex flex-col divide-y divide-border rounded-lg border border-border">
                {[...shown.levels].reverse().map((l) => (
                  <li key={l.level} className="flex gap-3 p-3">
                    <span aria-hidden="true" className="flex size-7 shrink-0 items-center justify-center rounded-full border border-border text-sm font-semibold tabular-nums text-muted-foreground">
                      {l.level}
                    </span>
                    <div>
                      <p className="font-semibold">
                        <span className="sr-only">Level {l.level}: </span>
                        {l.label}
                      </p>
                      <p className="text-sm text-muted-foreground">{l.descriptor}</p>
                    </div>
                  </li>
                ))}
              </ol>
            </Card>
          ) : (
            <Card>
              <p className="text-muted-foreground">Choose a rubric to see its levels, or make a new one.</p>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}

function Editor({ draft, setDraft, busy, onSave, onCancel }: { draft: Draft; setDraft: (d: Draft) => void; busy: boolean; onSave: () => void; onCancel: () => void }) {
  const [preview, setPreview] = React.useState<number | null>(null);
  const update = (key: number, patch: Partial<{ label: string; descriptor: string }>) => setDraft({ ...draft, levels: draft.levels.map((l) => (l.key === key ? { ...l, ...patch } : l)) });
  const remove = (key: number) => setDraft({ ...draft, levels: draft.levels.filter((l) => l.key !== key) });
  const add = () => setDraft({ ...draft, levels: [...draft.levels, { key: ++keySeed, label: "", descriptor: "" }] });
  const levels: RubricLevels = draft.levels.map((l, i) => ({ level: i + 1, label: l.label.trim() || `Level ${i + 1}`, descriptor: l.descriptor.trim() || "No descriptor yet." }));
  const ready = draft.name.trim() && draft.levels.every((l) => l.label.trim() && l.descriptor.trim());

  return (
    <Card className="gap-5">
      <form
        className="flex flex-col gap-5"
        onSubmit={(event) => {
          event.preventDefault();
          onSave();
        }}
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <h2 className="text-xl font-semibold">{draft.id ? "Edit rubric" : "New rubric"}</h2>
          <Button type="button" size="sm" variant="ghost" onClick={onCancel} disabled={busy}>
            <XIcon aria-hidden="true" /> Cancel
          </Button>
        </div>

        <label className="flex flex-col gap-1.5 text-sm font-semibold">
          Name
          <input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} maxLength={80} required placeholder="For example: Written reflection" className={cn(field, "min-h-11 font-normal")} />
        </label>

        <fieldset className="flex flex-col gap-3">
          <legend className="mb-1 text-sm font-semibold">Levels, lowest first</legend>
          {draft.locked && (
            <p role="note" className="flex items-start gap-2 rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground">
              <LockIcon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              Work has been scored with this rubric, so the number of levels is fixed. You can still improve the wording. Duplicate it to change the number of levels.
            </p>
          )}
          <ol className="flex flex-col gap-3">
            {draft.levels.map((l, i) => (
              <li key={l.key} className="flex gap-3 rounded-lg border border-border bg-background/60 p-3">
                <span aria-hidden="true" className="mt-2 flex size-7 shrink-0 items-center justify-center rounded-full border border-border text-sm font-semibold tabular-nums text-muted-foreground">
                  {i + 1}
                </span>
                <div className="flex min-w-0 flex-1 flex-col gap-2">
                  <label className="flex flex-col gap-1 text-sm font-semibold">
                    <span>
                      Level {i + 1} name{i === 0 ? " (lowest)" : i === draft.levels.length - 1 ? " (highest)" : ""}
                    </span>
                    <input value={l.label} onChange={(e) => update(l.key, { label: e.target.value })} maxLength={40} required className={cn(field, "min-h-11 font-normal")} />
                  </label>
                  <label className="flex flex-col gap-1 text-sm font-semibold">
                    Descriptor
                    <textarea value={l.descriptor} onChange={(e) => update(l.key, { descriptor: e.target.value })} maxLength={300} required rows={2} placeholder="What work at this level shows" className={cn(field, "py-2 font-normal")} />
                  </label>
                </div>
                {!draft.locked && draft.levels.length > RUBRIC_MIN_LEVELS && (
                  <Button type="button" size="icon" variant="ghost" className="shrink-0" onClick={() => remove(l.key)} disabled={busy}>
                    <Trash2Icon aria-hidden="true" />
                    <span className="sr-only">Remove level {i + 1}</span>
                  </Button>
                )}
              </li>
            ))}
          </ol>
          {!draft.locked && draft.levels.length < RUBRIC_MAX_LEVELS && (
            <Button type="button" variant="secondary" size="sm" className="w-fit" onClick={add} disabled={busy}>
              <PlusIcon aria-hidden="true" /> Add a level
            </Button>
          )}
        </fieldset>

        <section aria-labelledby="rubric-preview" className="flex flex-col gap-2 rounded-lg border border-dashed border-border p-3">
          <h3 id="rubric-preview" className="text-sm font-semibold text-muted-foreground">
            Preview: what a reviewer scores with
          </h3>
          <RubricControl levels={levels} value={preview} onChange={setPreview} label="Preview" />
        </section>

        <div className="flex flex-wrap justify-end gap-2 border-t border-border pt-4">
          <Button type="button" variant="ghost" onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy || !ready}>
            {draft.id ? "Save changes" : "Add to library"}
          </Button>
        </div>
      </form>
    </Card>
  );
}
