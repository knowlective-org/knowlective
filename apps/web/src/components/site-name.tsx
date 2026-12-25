"use client";

import { createContext, type ReactNode, useContext } from "react";
import { DEFAULT_BRAND_NAME } from "@/lib/brand-defaults";

// The site's name (lib/brand.ts) for client components that set the tab's
// title themselves. Given by the root layout.
const SiteNameContext = createContext<string>(DEFAULT_BRAND_NAME);

export function SiteNameProvider({ name, children }: { name: string; children: ReactNode }) {
  return <SiteNameContext.Provider value={name}>{children}</SiteNameContext.Provider>;
}

export const useSiteName = () => useContext(SiteNameContext);
