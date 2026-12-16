"use client";

import * as React from "react";
import Link, { useLinkStatus } from "next/link";
import { EllipsisIcon, SmartphoneIcon } from "lucide-react";
import type { NavItem } from "@/lib/app/nav";
import { cn } from "@/lib/utils";
import { Dialog, DialogDescription, DialogTitle, DialogTrigger, SheetContent } from "@/components/ui/dialog";
import { NavIcon } from "./nav-icon";
import { useAppInstall } from "./app-pwa";

const tab =
  "relative flex min-h-14 flex-1 flex-col items-center justify-center gap-1 rounded-md px-1 text-sm font-semibold transition-[color,transform] duration-150 ease-out [-webkit-tap-highlight-color:transparent] active:scale-95 motion-reduce:active:scale-100";

/** The tab's icon pill. A tapped tab lights up at once and pulses while its
 * page loads (like the sidebar's pending dot), so a slow page never feels
 * like a missed tap. Must render inside the tab's Link. */
function TabPill({ active, children }: { active: boolean; children: React.ReactNode }) {
  const { pending } = useLinkStatus();
  return (
    <span
      className={cn(
        "flex h-8 w-14 items-center justify-center rounded-full transition-colors duration-150",
        (active || pending) && "bg-accent",
        pending && "animate-[app-live-pulse_1s_ease-in-out_infinite]",
      )}
    >
      {children}
    </span>
  );
}

/** Phones and tablets: up to four primary destinations plus More. Reads the
 * same nav model as the sidebar. */
export function BottomTabs({ items, activeId }: { items: NavItem[]; activeId: string }) {
  const primary = items.filter((item) => item.primary).slice(0, 4);
  const rest = items.filter((item) => !primary.includes(item));
  const [open, setOpen] = React.useState(false);
  const moreActive = rest.some((item) => item.id === activeId);
  const app = useAppInstall();

  return (
    <nav
      aria-label="Main"
      className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-background/95 pr-[env(safe-area-inset-right)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] backdrop-blur lg:hidden"
    >
      <ul className="mx-auto flex max-w-xl items-stretch gap-1 px-2 py-1.5">
        {primary.map((item) => {
          const active = item.id === activeId;
          return (
            <li key={item.id} className="flex flex-1">
              <Link
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={cn(tab, active ? "text-primary" : "text-muted-foreground hover:text-foreground")}
              >
                <TabPill active={active}>
                  <NavIcon name={item.icon} className="size-5" />
                </TabPill>
                <span className="max-w-full truncate">{item.short ?? item.label}</span>
                {item.badge ? (
                  <>
                    <span aria-hidden="true" className="absolute top-1 right-[calc(50%-1.5rem)] size-2.5 rounded-full bg-primary ring-2 ring-background" />
                    <span className="sr-only">, {item.badge} new</span>
                  </>
                ) : null}
              </Link>
            </li>
          );
        })}
        {rest.length > 0 && (
          <li className="flex flex-1">
            <Dialog open={open} onOpenChange={setOpen}>
              <DialogTrigger className={cn(tab, moreActive ? "text-primary" : "text-muted-foreground hover:text-foreground")}>
                <span className={cn("flex h-8 w-14 items-center justify-center rounded-full", moreActive && "bg-accent")}>
                  <EllipsisIcon className="size-5" aria-hidden="true" />
                </span>
                <span>More</span>
              </DialogTrigger>
              <SheetContent>
                <DialogTitle>More</DialogTitle>
                <DialogDescription className="sr-only">Other places in the app</DialogDescription>
                <ul className="flex flex-col gap-1">
                  {rest.map((item) => (
                    <li key={item.id}>
                      <Link
                        href={item.href}
                        onClick={() => setOpen(false)}
                        aria-current={item.id === activeId ? "page" : undefined}
                        className="flex min-h-14 items-center gap-4 rounded-md px-3 py-2 transition-colors duration-150 hover:bg-muted"
                      >
                        <span className="flex size-10 items-center justify-center rounded-full bg-muted">
                          <NavIcon name={item.icon} className="size-5 text-muted-foreground" />
                        </span>
                        <span className="flex min-w-0 flex-1 flex-col">
                          <span className="text-base font-semibold">{item.label}</span>
                          <span className="text-sm text-muted-foreground">{item.soon ? "Coming soon" : item.subtitle}</span>
                        </span>
                        {item.soon && <span className="shrink-0 rounded-full border border-border px-2 py-0.5 text-xs font-semibold text-muted-foreground">Soon</span>}
                      </Link>
                    </li>
                  ))}
                  {app && (
                    <li className="mt-1 border-t border-border pt-2">
                      <button
                        type="button"
                        onClick={() => {
                          setOpen(false);
                          app.install();
                        }}
                        disabled={app.installing}
                        className="flex min-h-14 w-full items-center gap-4 rounded-md px-3 py-2 text-left transition-colors duration-150 hover:bg-muted disabled:opacity-60"
                      >
                        <span className="flex size-10 items-center justify-center rounded-full bg-accent">
                          <SmartphoneIcon className="size-5 text-accent-foreground" aria-hidden="true" />
                        </span>
                        <span className="flex min-w-0 flex-1 flex-col">
                          <span className="text-base font-semibold">Install the app</span>
                          <span className="text-sm text-muted-foreground">Open TGA from your home screen</span>
                        </span>
                      </button>
                    </li>
                  )}
                </ul>
              </SheetContent>
            </Dialog>
          </li>
        )}
      </ul>
    </nav>
  );
}
