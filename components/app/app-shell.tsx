"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { CommandIcon } from "lucide-react";
import { navFor, todayHref, VIEW_LABELS, type AppView, type NavItem } from "@/lib/app/nav";
import { cn } from "@/lib/utils";
import { Toaster } from "@/components/ui/sonner";
import { NavIcon } from "./nav-icon";
import { BrandLockup, StarMark } from "./brand-mark";
import { ThemeFlip, ThemeToggle } from "./theme";
import { RoleSwitcher } from "./role-switcher";
import { BottomTabs } from "./bottom-tabs";
import { CommandMenu, openCommandMenu } from "./command-menu";
import { ActiveView } from "./view-context";
import { useMajlisUnread } from "@/components/majlis/use-unread";

export type ShellViewer = {
  name: string;
  email: string;
  views: AppView[];
  defaultView: AppView;
  earnings: boolean;
};


/**
 * The signed-in app frame: a left sidebar from 1024px, a top bar plus bottom
 * tab bar below it. Both navs render the same `navFor()` model.
 *
 * The active view comes from `?as=` and is only ever one of `viewer.views`,
 * a list the server built from its own access rules. Switching is optimistic:
 * the label and nav change at once while the server renders the new view.
 */
export function AppShell({
  viewer,
  activeId,
  base = "/today",
  forcedView,
  layout = "page",
  majlisUnread,
  children,
}: {
  viewer: ShellViewer;
  activeId: string;
  /** Path of the Today route (the design preview passes its own). */
  base?: string;
  /** The design preview fixes the view instead of reading the URL. */
  forcedView?: AppView;
  /** "chat": no page padding, so a conversation can fill the screen. */
  layout?: "page" | "chat";
  /** The design preview fixes the Majlis unread count instead of polling it. */
  majlisUnread?: number;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const params = useSearchParams();
  const requested = params.get("as");
  const urlView = forcedView ?? viewer.views.find((view) => view === requested) ?? viewer.defaultView;
  const [view, setOptimisticView] = React.useOptimistic(urlView);
  const [switching, startTransition] = React.useTransition();

  const switchView = React.useCallback(
    (next: AppView) => {
      if (next === view) return;
      startTransition(() => {
        setOptimisticView(next);
        router.push(todayHref(next, viewer.defaultView, base), { scroll: false });
      });
      toast.success(`Now viewing as ${VIEW_LABELS[next]}`);
    },
    [base, router, setOptimisticView, view, viewer.defaultView],
  );

  const baseNav = navFor(view, viewer.defaultView, { earnings: viewer.earnings }, base);
  // The Majlis unread badge: polled for members, never in the design preview.
  const polled = useMajlisUnread(majlisUnread === undefined && !base.startsWith("/preview") && baseNav.some((item) => item.id === "majlis"));
  const unread = majlisUnread ?? polled;
  const nav = unread ? baseNav.map((item) => (item.id === "majlis" ? { ...item, badge: unread } : item)) : baseNav;
  const staff = viewer.views.some((item) => item !== "student" && item !== "sponsor");
  const canSwitch = staff && viewer.views.length > 1;
  const context = React.useMemo(() => ({ view, switching, switchView }), [view, switching, switchView]);

  return (
    <ActiveView.Provider value={context}>
      <div data-ui="app" className="min-h-dvh bg-background font-ui text-foreground antialiased">
        <a
          href="#main"
          className="sr-only z-50 rounded-full bg-primary px-5 py-3 font-semibold text-primary-foreground focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
        >
          Skip to main content
        </a>

        {/* Desktop sidebar */}
        <aside className="fixed inset-y-0 left-0 z-30 hidden w-72 flex-col border-r border-border bg-sidebar lg:flex">
          <div className="px-6 pt-6 pb-4">
            <Link href={todayHref(view, viewer.defaultView, base)} className="inline-flex rounded-md">
              <BrandLockup />
            </Link>
          </div>
          {canSwitch && (
            <div className="px-4 pb-3">
              <RoleSwitcher views={viewer.views} />
            </div>
          )}
          <nav aria-label="Main" className="flex-1 overflow-y-auto px-3 py-2">
            <SidebarList items={nav} activeId={activeId} />
          </nav>
          <div className="flex flex-col gap-3 border-t border-border p-4">
            {staff && (
              <button
                type="button"
                onClick={openCommandMenu}
                className="flex min-h-11 items-center justify-between rounded-md border border-border bg-card px-3 text-sm text-muted-foreground transition-colors duration-150 hover:text-foreground"
              >
                <span className="flex items-center gap-2">
                  <CommandIcon className="size-4" aria-hidden="true" /> Jump to…
                </span>
                <kbd className="rounded border border-border bg-muted px-1.5 py-0.5 font-ui text-xs">Ctrl K</kbd>
              </button>
            )}
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold">{viewer.name}</p>
                {viewer.email && <p className="truncate text-sm text-muted-foreground">{viewer.email}</p>}
              </div>
              <ThemeToggle />
            </div>
          </div>
        </aside>

        {/* Mobile top bar */}
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-2 border-b border-border bg-background/90 px-3 backdrop-blur lg:hidden">
          <Link href={todayHref(view, viewer.defaultView, base)} className="inline-flex min-h-11 items-center gap-2 rounded-md px-1">
            <StarMark className="size-7" />
            <span className="text-base font-bold">TGA</span>
          </Link>
          <div className="flex items-center gap-1">
            {canSwitch && <RoleSwitcher views={viewer.views} compact />}
            {staff && (
              <button
                type="button"
                onClick={openCommandMenu}
                className="inline-flex size-11 items-center justify-center rounded-full text-muted-foreground transition-colors duration-150 hover:bg-accent hover:text-accent-foreground"
              >
                <CommandIcon className="size-5" aria-hidden="true" />
                <span className="sr-only">Jump to a page</span>
              </button>
            )}
            <ThemeFlip />
          </div>
        </header>

        <div className="lg:pl-72">
          <main
            id="main"
            tabIndex={-1}
            aria-busy={switching}
            className={cn(
              "outline-none",
              layout === "chat" ? "w-full pb-[calc(4.25rem+env(safe-area-inset-bottom))] lg:pb-0" : "mx-auto w-full max-w-6xl px-4 pt-6 pb-32 sm:px-6 lg:px-10 lg:pt-10 lg:pb-16",
            )}
          >
            {children}
          </main>
        </div>

        <BottomTabs items={nav} activeId={activeId} />
        <Toaster />
        {staff && <CommandMenu nav={nav} views={canSwitch ? viewer.views : []} />}
      </div>
    </ActiveView.Provider>
  );
}

function SidebarList({ items, activeId }: { items: NavItem[]; activeId: string }) {
  return (
    <ul className="flex flex-col gap-1">
      {items.map((item) => {
        const active = item.id === activeId;
        return (
          <li key={item.id}>
            <Link
              href={item.href}
              aria-current={active ? "page" : undefined}
              className={cn(
                "group relative flex min-h-12 items-center gap-3 rounded-md px-3 py-2 transition-colors duration-150 ease-out",
                active ? "bg-accent text-accent-foreground" : "text-foreground hover:bg-muted",
              )}
            >
              {active && <span aria-hidden="true" className="absolute top-2 bottom-2 left-0 w-1 rounded-full bg-primary" />}
              <NavIcon name={item.icon} className={cn("size-5 shrink-0", active ? "text-primary" : "text-muted-foreground group-hover:text-foreground")} />
              <span className="flex min-w-0 flex-col">
                <span className="truncate text-base font-semibold">{item.label}</span>
                <span className="truncate text-sm text-muted-foreground">{item.subtitle}</span>
              </span>
              {item.badge ? (
                <span className="ml-auto shrink-0 rounded-full bg-primary px-2 text-sm font-semibold text-primary-foreground tabular-nums">
                  {item.badge > 99 ? "99+" : item.badge}
                  <span className="sr-only"> new</span>
                </span>
              ) : null}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
