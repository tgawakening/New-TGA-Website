"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowRightIcon, PaperclipIcon, SearchIcon } from "lucide-react";
import { searchKey, textDirection } from "@/lib/notes/doc";
import type { MyNote } from "@/lib/notes/notes";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/app/empty-state";

/* "My notes": every class note of the signed-in student, newest first, with an
 * instant search over titles and text. Each opens its own class with the notes
 * panel open. */

export function MyNotes({ notes, timeZone }: { notes: MyNote[]; timeZone?: string }) {
  const [query, setQuery] = React.useState("");
  const index = React.useMemo(() => notes.map((note) => ({ note, key: searchKey(`${note.title}\n${note.text}`) })), [notes]);
  const words = searchKey(React.useDeferredValue(query)).split(/\s+/).filter(Boolean);
  const found = index.filter(({ key }) => words.every((w) => key.includes(w))).map(({ note }) => note);
  const day = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone });

  /** The first line with a searched word, or how the note begins. */
  const excerpt = (text: string) => {
    const lines = text.split("\n").filter((line) => line.trim());
    const at = words.length ? lines.findIndex((line) => words.some((w) => searchKey(line).includes(w))) : 0;
    return lines.slice(Math.max(0, at)).join(" · ").slice(0, 320);
  };

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-3">
        <h1 className="text-[2.25rem] leading-[1.05] font-semibold tracking-[-0.02em] sm:text-[3.25rem]">My notes</h1>
        <p className="max-w-2xl text-lg text-muted-foreground">Everything you have written for your classes. Only you and your teachers can see it.</p>
      </header>

      {notes.length === 0 ? (
        <Card>
          <EmptyState illustration="tasks" title="No notes yet. Open a class recording and choose “Take notes while watching”." action={{ label: "Go to my classes", href: "/classes" }} />
        </Card>
      ) : (
        <>
          <label className="relative block max-w-xl">
            <span className="sr-only">Search my notes</span>
            <SearchIcon className="pointer-events-none absolute top-1/2 left-4 size-5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <input type="search" dir="auto" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search my notes" className="h-12 w-full rounded-full border border-input bg-card pr-5 pl-12 text-lg outline-none placeholder:text-muted-foreground focus-visible:ring-[3px] focus-visible:ring-ring/40" />
          </label>
          <p role="status" className="text-sm text-muted-foreground">
            {words.length ? `${found.length} of ${notes.length} ${notes.length === 1 ? "note" : "notes"}` : `${notes.length} ${notes.length === 1 ? "note" : "notes"}`}
          </p>
          {found.length ? (
            <ul className="flex flex-col gap-3">
              {found.map((note) => {
                const text = excerpt(note.text);
                return (
                  <li key={note.id}>
                    <Link href={note.href} className="group flex flex-col gap-1.5 rounded-lg border border-border bg-card p-4 shadow-card transition-colors duration-150 hover:border-primary sm:p-5">
                      <span className="flex items-start justify-between gap-3">
                        <span className="text-lg leading-snug font-semibold text-balance">{note.title}</span>
                        <ArrowRightIcon className="mt-1 size-5 shrink-0 text-primary" aria-hidden="true" />
                      </span>
                      <span className="flex flex-wrap items-center gap-x-3 text-sm text-muted-foreground">
                        <time dateTime={note.date}>{day.format(new Date(note.date))}</time>
                        {note.files > 0 && (
                          <span className="inline-flex items-center gap-1">
                            <PaperclipIcon className="size-3.5" aria-hidden="true" /> {note.files} {note.files === 1 ? "file" : "files"}
                          </span>
                        )}
                      </span>
                      {text && (
                        <span dir={textDirection(text) ?? undefined} className="line-clamp-2 text-base">
                          {text}
                        </span>
                      )}
                    </Link>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="text-base text-muted-foreground">No notes match your search.</p>
          )}
        </>
      )}
    </div>
  );
}
