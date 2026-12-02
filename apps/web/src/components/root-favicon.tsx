"use client";

import { useEffect } from "react";
import { withBasePath } from "@/lib/base-path";

const SITE_ICONS = 'link[rel~="icon"]:not([data-root-favicon])';

// The knowledge root's favicon (lib/root-favicon.ts) in the browser's tab
// while one of its pages is open; the site's icon again when it's left.
// Done here rather than in the page's metadata, which can't take the site's
// icon (lib/site-favicon.ts, set in the root layout) away. The site's icon
// links are set aside (their rel changed) while ours is in, so it's the one
// the browser uses, and put back as they were. Next.js may render the
// metadata again meanwhile (a refresh: new links, or the rel set back), so
// the head is watched and those are set aside too.
export function RootFavicon({ href }: { href: string | null }) {
  useEffect(() => {
    if (!href) return;
    const theirs = new Set<HTMLLinkElement>();
    const setAside = () => {
      for (const link of document.querySelectorAll<HTMLLinkElement>(SITE_ICONS)) {
        link.dataset.knRel = link.rel;
        link.rel = "knowlective-site-icon";
        theirs.add(link);
      }
    };
    setAside();
    const ours = document.createElement("link");
    ours.rel = "icon";
    ours.href = withBasePath(href);
    ours.dataset.rootFavicon = "";
    document.head.append(ours);
    // Our own rel changes don't match SITE_ICONS, so this doesn't loop.
    const observer = new MutationObserver(setAside);
    observer.observe(document.head, { childList: true, subtree: true, attributes: true, attributeFilter: ["rel"] });
    return () => {
      observer.disconnect();
      ours.remove();
      for (const link of theirs) {
        if (link.dataset.knRel) link.rel = link.dataset.knRel;
        delete link.dataset.knRel;
      }
    };
  }, [href]);
  return null;
}
