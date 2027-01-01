"use client";

import * as React from "react";
import Link, { useLinkStatus } from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { CommandIcon, GlobeIcon, MonitorDownIcon } from "lucide-react";
import { MushirLanternIcon } from "@/components/mushir/lantern-icon";
import { navFor, TEACHER_ACCOUNT_HREF, todayHref, viewLabel, type AppView, type NavItem, type ViewLabels } from "@/lib/app/nav";
import { applyLaunchGates, featureOpen, isStaffViewer } from "@/lib/app/launch-flags";
import { cn } from "@/lib/utils";
import { Toaster } from "@/components/ui/sonner";
import { NavIcon } from "./nav-icon";
import { AppLogo, BrandLockup } from "./brand-mark";
import { AccountMenu } from "./account-menu";
import { RoleSwitcher } from "./role-switcher";
import { BottomTabs } from "./bottom-tabs";
import { AppOfflineBanner, AppPwaProvider, useAppInstall } from "./app-pwa";
import { CommandMenu, openCommandMenu } from "./command-menu";
import { ManualNoticeBanner } from "@/components/sirah/manual-notice-banner";
import { ActiveView } from "./view-context";
import { useMajlisUnread } from "@/components/majlis/use-unread";
import { Mushir, openMushir } from "@/components/mushir/mushir";

export type ShellViewer = {
  name: string;
  email: string;
  views: AppView[];
  defaultView: AppView;
  earnings: boolean;
  /** Label overrides: a delegated Admin's super_admin view reads "Admin". */
  viewLabels?: ViewLabels;
  /** Referral partner of a student's newest Sīrah order, shown under the name (display only). */
  partner?: string | null;
};


/**
 * The signed-in app frame: a left sidebar from 1024px, a top bar plus bottom
 * tab bar below it. Both navs render the same `navFor()` model. The account
 * menu (profile, account, theme, sign out) sits at the foot of the sidebar and
 * at the end of the mobile top bar.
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
  badges,
  mushir,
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
  /** Counts the server already read for other nav items (e.g. unread updates), by nav id. */
  badges?: Record<string, number>;
  /** Mushir, the help guide. Off in the design previews unless one passes its own props. */
  mushir?: false | React.ComponentProps<typeof Mushir>;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const params = useSearchParams();
  const requested = params?.get("as") ?? null;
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
      toast.success(`Now viewing as ${viewLabel(next, viewer.viewLabels)}`);
    },
    [base, router, setOptimisticView, view, viewer.defaultView, viewer.viewLabels],
  );

  // Launch gates: features not open to this viewer yet are listed apart as "Coming soon".
  const baseNav = applyLaunchGates(navFor(view, viewer.defaultView, { earnings: viewer.earnings }, base), viewer.views);
  // The Majlis unread badge: polled for members, never in the design preview.
  const polled = useMajlisUnread(majlisUnread === undefined && !base.startsWith("/preview") && baseNav.some((item) => item.id === "majlis" && !item.soon));
  const unread = majlisUnread ?? polled;
  const counts: Record<string, number | undefined> = { ...badges, majlis: unread || undefined };
  const nav = baseNav.map((item) => (counts[item.id] ? { ...item, badge: counts[item.id] } : item));
  const staff = viewer.views.some((item) => item !== "student" && item !== "sponsor");
  const majlisOpen = featureOpen("majlis", viewer.views);
  // The "Viewing as" switcher is for the team (Super Admin, Manager, Community
  // Lead), who preview other views. A teacher views as teacher only.
  const canSwitch = isStaffViewer(viewer.views) && viewer.views.length > 1;
  // A teacher's account lives on the account page; everyone else's on /dashboard.
  const accountHref = view === "teacher" || (viewer.views.includes("teacher") && !viewer.views.includes("student")) ? TEACHER_ACCOUNT_HREF : "/dashboard";
  // Mushir: every signed-in viewer. On full-height chat pages the floating
  // button would cover the composer, so it opens from a Help button instead.
  const showMushir = mushir !== false && (mushir !== undefined || !base.startsWith("/preview"));
  const mushirFloating = layout !== "chat";
  const context = React.useMemo(() => ({ view, switching, switchView }), [view, switching, switchView]);

  return (
    <ActiveView.Provider value={context}>
      <div data-ui="app" className="min-h-dvh bg-background font-ui text-foreground antialiased">
        <AppPwaProvider>
          <a
            href="#main"
            className="sr-only z-50 rounded-full bg-primary px-5 py-3 font-semibold text-primary-foreground focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
          >
            Skip to main content
          </a>

          {/* Desktop sidebar */}
          <aside className="fixed inset-y-0 left-0 z-30 hidden w-68 flex-col border-r border-border bg-sidebar lg:flex">
            <div className="px-6 pt-7 pb-6">
              <Link href={todayHref(view, viewer.defaultView, base)} className="inline-flex rounded-md">
                <BrandLockup />
              </Link>
            </div>
            {canSwitch && (
              <div className="px-4 pb-4">
                <RoleSwitcher views={viewer.views} labels={viewer.viewLabels} />
              </div>
            )}
            <nav aria-label="Main" className="flex-1 overflow-y-auto overscroll-contain px-3 pb-4">
              <SidebarList items={nav} activeId={activeId} />
            </nav>
            <div className="flex flex-col gap-2 border-t border-border p-3">
              <SidebarInstall />
              <MainSiteLink />
              {staff && (
                <button
                  type="button"
                  onClick={openCommandMenu}
                  className="flex min-h-10 items-center justify-between rounded-lg px-3 text-sm text-muted-foreground transition-colors duration-200 hover:bg-muted hover:text-foreground"
                >
                  <span className="flex items-center gap-2">
                    <CommandIcon className="size-4" aria-hidden="true" /> Jump to…
                  </span>
                  <kbd className="rounded border border-border bg-card px-1.5 py-0.5 font-ui text-xs">Ctrl K</kbd>
                </button>
              )}
              {showMushir && !mushirFloating && (
                <button
                  type="button"
                  onClick={openMushir}
                  className="flex min-h-10 items-center gap-2 rounded-lg px-3 text-sm text-muted-foreground transition-colors duration-200 hover:bg-muted hover:text-foreground"
                >
                  <MushirLanternIcon className="size-4" /> Ask Mushir
                </button>
              )}
              <AccountMenu name={viewer.name} email={viewer.email} partner={viewer.partner} profile={majlisOpen} accountHref={accountHref} />
            </div>
          </aside>

          {/* Mobile top bar */}
          {/* Safe areas: below a notch or status bar, clear of rounded corners in landscape. */}
          <header className="sticky top-0 z-30 flex h-[calc(4rem+env(safe-area-inset-top))] items-center justify-between gap-2 border-b border-border bg-background/85 pt-[env(safe-area-inset-top)] pr-[max(0.75rem,env(safe-area-inset-right))] pl-[max(0.75rem,env(safe-area-inset-left))] backdrop-blur-xl backdrop-saturate-150 lg:hidden">
            <Link href={todayHref(view, viewer.defaultView, base)} className="inline-flex min-h-11 items-center gap-2.5 rounded-md px-1">
              <AppLogo className={cn("w-28", (canSwitch || staff) && "max-sm:w-24")} sizes="112px" />
            </Link>
            <div className="flex items-center gap-1">
              {canSwitch && <RoleSwitcher views={viewer.views} labels={viewer.viewLabels} compact />}
              {staff && (
                <button
                  type="button"
                  onClick={openCommandMenu}
                  className="inline-flex size-11 items-center justify-center rounded-full text-muted-foreground transition-colors duration-200 hover:bg-muted hover:text-foreground"
                >
                  <CommandIcon className="size-5" aria-hidden="true" />
                  <span className="sr-only">Jump to a page</span>
                </button>
              )}
              {showMushir && !mushirFloating && (
                <button
                  type="button"
                  onClick={openMushir}
                  className="inline-flex size-11 items-center justify-center rounded-full text-muted-foreground transition-colors duration-200 hover:bg-muted hover:text-foreground"
                >
                  <MushirLanternIcon className="size-5" />
                  <span className="sr-only">Ask Mushir, the help guide</span>
                </button>
              )}
              <MainSiteLink compact tight={canSwitch || staff} />
              <AccountMenu name={viewer.name} email={viewer.email} partner={viewer.partner} profile={majlisOpen} accountHref={accountHref} compact />
            </div>
          </header>

          <div className="lg:pl-68">
            <AppOfflineBanner />
            {view === "student" && !base.startsWith("/preview") && <ManualNoticeBanner />}
            <main
              id="main"
              tabIndex={-1}
              aria-busy={switching}
              className={cn(
                "app-enter outline-none",
                // Class notes open beside (or, on phones, over) the page: more width, above the bars.
                "has-[[data-notes-open]]:relative max-lg:has-[[data-notes-open]]:z-45 lg:has-[[data-notes-open]]:max-w-[96rem] lg:has-[[data-notes-open]]:px-6",
                layout === "chat"
                  ? "w-full pb-[calc(4.25rem+env(safe-area-inset-bottom))] lg:pb-0"
                  : "mx-auto w-full max-w-[72rem] pt-8 pr-[max(1.25rem,env(safe-area-inset-right))] pb-32 pl-[max(1.25rem,env(safe-area-inset-left))] sm:pr-[max(2rem,env(safe-area-inset-right))] sm:pl-[max(2rem,env(safe-area-inset-left))] lg:px-14 lg:pt-14 lg:pb-24",
              )}
            >
              {children}
            </main>
          </div>

          <BottomTabs items={nav} activeId={activeId} />
          <Toaster />
          {staff && <CommandMenu nav={nav} views={canSwitch ? viewer.views : []} labels={viewer.viewLabels} />}
          {showMushir && <Mushir floating={mushirFloating} {...(mushir || {})} />}
        </AppPwaProvider>
      </div>
    </ActiveView.Provider>
  );
}

/** The way back to the public site (the homepage) from inside the app. The
 * app opens into the LMS; this is the escape hatch. A plain link: the
 * session is untouched, so coming back to the app needs no sign-in. */
function MainSiteLink({ compact = false, tight = false }: { compact?: boolean; tight?: boolean }) {
  if (compact) {
    // Students' top bar has room for the words; a staff bar (role switcher,
    // Jump to) shows the icon alone on small phones.
    return (
      <Link
        href="/"
        prefetch={false}
        className={cn(
          "inline-flex min-h-11 items-center gap-1.5 rounded-full px-3 text-sm font-medium text-muted-foreground transition-colors duration-200 hover:bg-muted hover:text-foreground",
          tight && "max-sm:size-11 max-sm:justify-center max-sm:px-0",
        )}
      >
        <GlobeIcon className="size-4" aria-hidden="true" />
        <span className={cn(tight && "max-sm:sr-only")}>Main site</span>
      </Link>
    );
  }
  return (
    <Link
      href="/"
      prefetch={false}
      className="flex min-h-10 items-center gap-2 rounded-lg px-3 text-sm text-muted-foreground transition-colors duration-200 hover:bg-muted hover:text-foreground"
    >
      <GlobeIcon className="size-4" aria-hidden="true" /> Main site
    </Link>
  );
}

/** Desktop: install the app, while it is not installed or running as the app. */
function SidebarInstall() {
  const app = useAppInstall();
  if (!app) return null;
  return (
    <button
      type="button"
      onClick={app.install}
      disabled={app.installing}
      className="flex min-h-10 items-center gap-2 rounded-lg px-3 text-sm text-muted-foreground transition-colors duration-200 hover:bg-muted hover:text-foreground disabled:opacity-60"
    >
      <MonitorDownIcon className="size-4" aria-hidden="true" /> {app.installing ? "Opening install…" : "Install the app"}
    </button>
  );
}

/** A nav link that shows, in place, that its page is on the way. */
function PendingDot() {
  const { pending } = useLinkStatus();
  return (
    <span
      aria-hidden="true"
      className={cn(
        "ml-auto size-1.5 shrink-0 rounded-full bg-primary transition-opacity duration-300",
        pending ? "animate-[app-live-pulse_1s_ease-in-out_infinite] opacity-100" : "opacity-0",
      )}
    />
  );
}

function SidebarList({ items, activeId }: { items: NavItem[]; activeId: string }) {
  const ready = items.filter((item) => !item.soon);
  const soon = items.filter((item) => item.soon);
  return (
    <>
      <SidebarItems items={ready} activeId={activeId} />
      {soon.length > 0 && (
        <div className="mt-6 border-t border-border pt-4">
          <p id="nav-soon" className="px-3 pb-1.5 text-[0.8125rem] font-semibold text-muted-foreground">
            Coming soon
          </p>
          <SidebarItems items={soon} activeId={activeId} labelledBy="nav-soon" />
        </div>
      )}
    </>
  );
}

function SidebarItems({ items, activeId, labelledBy }: { items: NavItem[]; activeId: string; labelledBy?: string }) {
  return (
    <ul className="flex flex-col gap-0.5" aria-labelledby={labelledBy}>
      {items.map((item) => {
        const active = item.id === activeId;
        return (
          <li key={item.id}>
            <Link
              href={item.href}
              title={item.subtitle}
              aria-current={active ? "page" : undefined}
              className={cn(
                "group relative flex min-h-11 items-center gap-3 rounded-lg px-3 py-2 text-[0.9375rem] transition-[background-color,color] duration-200 ease-out",
                active ? "bg-card font-semibold text-foreground shadow-card ring-1 ring-border" : "text-muted-foreground hover:bg-muted hover:text-foreground",
              )}
            >
              <NavIcon name={item.icon} className={cn("size-[1.125rem] shrink-0 transition-colors duration-200", active ? "text-primary" : "text-muted-foreground group-hover:text-foreground")} />
              <span className="truncate">{item.label}</span>
              {item.soon ? (
                <span className="ml-auto shrink-0 rounded-full border border-border px-2 py-0.5 text-xs font-semibold text-muted-foreground">Soon</span>
              ) : item.badge ? (
                <span className="ml-auto shrink-0 rounded-full bg-primary px-2 py-0.5 text-xs font-semibold text-primary-foreground tabular-nums">
                  {item.badge > 99 ? "99+" : item.badge}
                  <span className="sr-only"> new</span>
                </span>
              ) : (
                <PendingDot />
              )}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
