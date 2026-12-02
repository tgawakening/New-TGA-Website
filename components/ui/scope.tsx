"use client";

import * as React from "react";

/* Which token scope portalled surfaces (dialogs, sheets, menus) carry. Inside
 * the app shell it is "app"; a component embedded in an older page wraps
 * itself in <UiScope island dark?> so its portals get the same self-contained
 * tokens as the component, without restyling the host page. */

type Scope = { ui: "app" | "island"; dark: boolean };
const ScopeContext = React.createContext<Scope>({ ui: "app", dark: false });

export function UiScope({ island = false, dark = false, children }: { island?: boolean; dark?: boolean; children: React.ReactNode }) {
  const value = React.useMemo<Scope>(() => ({ ui: island ? "island" : "app", dark }), [island, dark]);
  return <ScopeContext.Provider value={value}>{children}</ScopeContext.Provider>;
}

/** Props for a portalled root: the scope attribute and, for a dark island, the .dark class. */
export function useScopeProps(): { "data-ui": "app" | "island"; scopeClass: string } {
  const { ui, dark } = React.useContext(ScopeContext);
  return { "data-ui": ui, scopeClass: ui === "island" && dark ? "dark" : "" };
}
