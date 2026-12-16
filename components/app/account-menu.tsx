"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTheme } from "next-themes";
import { ChevronsUpDownIcon, LogOutIcon, MonitorIcon, SmartphoneIcon, MoonIcon, SunIcon, UserRoundIcon, WalletCardsIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { PartnerBadge } from "./partner-badge";
import { useAppInstall } from "./app-pwa";

export const initialsOf = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join("") || "?";

/** A person's initials in the app's one avatar frame. */
export function Avatar({ name, className }: { name: string; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-brand-soft font-display text-sm font-semibold text-accent-foreground ring-1 ring-border",
        className,
      )}
    >
      {initialsOf(name)}
    </span>
  );
}

/**
 * The signed-in person: profile, account, theme and sign out. Sign out posts
 * to the existing /api/logout (the same call the old account menu made).
 */
export function AccountMenu({
  name,
  email,
  partner = null,
  compact = false,
  profile = true,
  accountHref = "/dashboard",
}: {
  name: string;
  email: string;
  /** Referral partner of the student's newest Sīrah order; nothing for a direct student. */
  partner?: string | null;
  compact?: boolean;
  /** The Majlis profile link (off while the Majlis is Coming soon for this viewer). */
  profile?: boolean;
  /** Where "My account" goes: /dashboard (registration and payments), or a teacher's account page. */
  accountHref?: string;
}) {
  const router = useRouter();
  const { theme, setTheme } = useTheme();
  const [leaving, setLeaving] = React.useState(false);
  // Inside the AppShell only, and only while the app is not installed.
  const app = useAppInstall();

  const signOut = async () => {
    setLeaving(true);
    await fetch("/api/logout", { method: "POST" });
    router.push("/login");
    router.refresh();
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className={cn(
          "group inline-flex items-center gap-3 rounded-lg text-left transition-colors duration-200 ease-out hover:bg-muted data-[state=open]:bg-muted",
          compact ? "size-11 justify-center rounded-full" : "w-full p-2",
        )}
      >
        <Avatar name={name} />
        {!compact && (
          <>
            <span className="flex min-w-0 flex-1 flex-col leading-tight">
              <span className="truncate text-sm font-semibold">{name}</span>
              <PartnerBadge partner={partner} className="my-0.5 px-2 text-xs" />
              {email && <span className="truncate text-[0.8125rem] text-muted-foreground">{email}</span>}
            </span>
            <ChevronsUpDownIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          </>
        )}
        <span className="sr-only">Account menu</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align={compact ? "end" : "start"} side={compact ? "bottom" : "top"} className="w-64">
        <DropdownMenuLabel className="flex flex-col gap-0.5 text-foreground">
          <span className="truncate">{name}</span>
          <PartnerBadge partner={partner} className="my-0.5 px-2 text-xs" />
          {email && <span className="truncate font-normal text-muted-foreground">{email}</span>}
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        {profile && accountHref === "/dashboard" && (
          <DropdownMenuItem asChild>
            <Link href="/account/profile">
              <UserRoundIcon className="size-4 text-muted-foreground" aria-hidden="true" /> Majlis profile
            </Link>
          </DropdownMenuItem>
        )}
        <DropdownMenuItem asChild>
          {accountHref === "/dashboard" ? (
            <Link href="/dashboard">
              <WalletCardsIcon className="size-4 text-muted-foreground" aria-hidden="true" /> Account and payments
            </Link>
          ) : (
            <Link href={accountHref}>
              <UserRoundIcon className="size-4 text-muted-foreground" aria-hidden="true" /> My account
            </Link>
          )}
        </DropdownMenuItem>
        {app && (
          <DropdownMenuItem disabled={app.installing} onSelect={app.install}>
            <SmartphoneIcon className="size-4 text-muted-foreground" aria-hidden="true" /> Install the app
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuLabel>Appearance</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={theme ?? "system"} onValueChange={setTheme}>
          <DropdownMenuRadioItem value="light">
            <SunIcon className="size-4 text-muted-foreground" aria-hidden="true" /> Light
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="dark">
            <MoonIcon className="size-4 text-muted-foreground" aria-hidden="true" /> Dark
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="system">
            <MonitorIcon className="size-4 text-muted-foreground" aria-hidden="true" /> System
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          disabled={leaving}
          onSelect={(event) => {
            event.preventDefault();
            void signOut();
          }}
        >
          <LogOutIcon className="size-4 text-muted-foreground" aria-hidden="true" /> {leaving ? "Signing out…" : "Sign out"}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
