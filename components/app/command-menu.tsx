"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { useTheme } from "next-themes";
import { EyeIcon, MonitorIcon, MoonIcon, SunIcon } from "lucide-react";
import { viewLabel, type AppView, type NavItem, type ViewLabels } from "@/lib/app/nav";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { NavIcon } from "./nav-icon";
import { useActiveView } from "./view-context";

const OPEN_EVENT = "tga:command-menu";
export const openCommandMenu = () => window.dispatchEvent(new Event(OPEN_EVENT));

/** Staff quick navigation: Ctrl/⌘ K anywhere in the app shell. Lists only the
 * destinations already in this viewer's nav, so it never reveals a page the
 * sidebar would not. */
export function CommandMenu({ nav, views, labels }: { nav: NavItem[]; views: AppView[]; labels?: ViewLabels }) {
  const [open, setOpen] = React.useState(false);
  const router = useRouter();
  const { setTheme } = useTheme();
  const active = useActiveView();

  React.useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() === "k" && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        setOpen((value) => !value);
      }
    };
    const onOpen = () => setOpen(true);
    window.addEventListener("keydown", onKey);
    window.addEventListener(OPEN_EVENT, onOpen);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener(OPEN_EVENT, onOpen);
    };
  }, []);

  const run = (fn: () => void) => {
    setOpen(false);
    fn();
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent showClose={false} className="max-w-xl gap-0 overflow-hidden p-0">
        <DialogTitle className="sr-only">Jump to</DialogTitle>
        <DialogDescription className="sr-only">Search for a page or an action</DialogDescription>
        <Command loop>
          <CommandInput placeholder="Where to?" />
          <CommandList>
            <CommandEmpty>Nothing matches that. Try a page name.</CommandEmpty>
            <CommandGroup heading="Go to">
              {nav.map((item) => (
                <CommandItem key={item.id} value={`${item.label} ${item.subtitle}`} onSelect={() => run(() => router.push(item.href))}>
                  <NavIcon name={item.icon} />
                  <span className="font-semibold">{item.label}</span>
                  <span className="truncate text-sm text-muted-foreground">{item.subtitle}</span>
                </CommandItem>
              ))}
            </CommandGroup>
            {views.length > 1 && active && (
              <CommandGroup heading="Show Today as">
                {views.map((view) => (
                  <CommandItem key={view} value={`View as ${viewLabel(view, labels)}`} onSelect={() => run(() => active.switchView(view))}>
                    <EyeIcon />
                    {viewLabel(view, labels)}
                    {view === active.view && <span className="ml-auto text-sm text-muted-foreground">Current</span>}
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
            <CommandGroup heading="Theme">
              <CommandItem value="Light theme" onSelect={() => run(() => setTheme("light"))}>
                <SunIcon /> Light theme
              </CommandItem>
              <CommandItem value="Dark theme" onSelect={() => run(() => setTheme("dark"))}>
                <MoonIcon /> Dark theme
              </CommandItem>
              <CommandItem value="System theme" onSelect={() => run(() => setTheme("system"))}>
                <MonitorIcon /> Match my device
              </CommandItem>
            </CommandGroup>
          </CommandList>
        </Command>
      </DialogContent>
    </Dialog>
  );
}
