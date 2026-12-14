import { ExternalLinkIcon, LinkIcon } from "lucide-react";

/** A shared document link, shown as the address plus an "open" action. */
export function SharedLink({ href, label }: { href: string; label: string }) {
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-border p-3">
      <LinkIcon className="size-5 shrink-0 text-primary" aria-hidden="true" />
      <span className="min-w-0 flex-1 truncate text-base text-muted-foreground" title={href}>
        {href}
      </span>
      <a href={href} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-1.5 rounded-sm text-sm font-semibold text-primary hover:underline">
        {label} <ExternalLinkIcon className="size-4" aria-hidden="true" />
      </a>
    </div>
  );
}
