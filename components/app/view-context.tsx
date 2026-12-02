"use client";

import * as React from "react";
import type { AppView } from "@/lib/app/nav";

export type ViewContext = { view: AppView; switching: boolean; switchView: (view: AppView) => void };
export const ActiveView = React.createContext<ViewContext | null>(null);
export const useActiveView = () => React.useContext(ActiveView);
