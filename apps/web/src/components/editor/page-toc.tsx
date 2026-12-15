"use client";

import { useTranslations } from "next-intl";
import { useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import type { BlockNoteEditor } from "@blocknote/core";
import { Icon } from "@/components/icons";
import { useReview } from "./review-pane";
import { type TocHeading, tocHeadings } from "./toc";
import styles from "./page-toc.module.css";

// A document page's table of contents on the right of its body (wide screens
// only, never printed or exported): the page's headings (H2–H6), the one
// being read marked, each scrolling to its heading. Made from the headings as
// they are, like the toc block (toc-block.tsx). Not shown while a review
// thread is open (its pane takes the right side) or when there's no heading.
// It can be minimized to an icon (remembered per browser, in localStorage),
// giving the body the width back. Never server-rendered (the editor and the
// public page's document load with ssr: false), so the first render already
// reads localStorage (getSnapshot, not the server snapshot): no flash of the
// expanded list. If it ever is server-rendered, set the state before drawing
// as lib/sidebar-hidden.ts does.
export function PageTocLayout({ editor, children }: { editor: BlockNoteEditor; children: ReactNode }) {
  const headings = useHeadings(editor);
  const review = useReview();
  const shown = headings.length > 0 && !review?.activeId;
  const collapsed = useSyncExternalStore(watchCollapsed, readCollapsed, () => false);

  return (
    <div className={shown ? (collapsed ? styles.layoutCollapsed : styles.layout) : undefined} data-ui="PageTocLayout">
      <div className={styles.body}>{children}</div>
      {shown && <PageToc editor={editor} headings={headings} collapsed={collapsed} />}
    </div>
  );
}

const COLLAPSED_KEY = "knowlective-toc-collapsed";
const COLLAPSED_EVENT = "knowlective-toc-collapsed";

function readCollapsed(): boolean {
  try {
    return localStorage.getItem(COLLAPSED_KEY) === "1";
  } catch {
    return false;
  }
}

// Follows this tab (the event) and the others (storage).
function watchCollapsed(onChange: () => void) {
  const onStorage = (e: StorageEvent) => {
    if (e.key === COLLAPSED_KEY) onChange();
  };
  window.addEventListener(COLLAPSED_EVENT, onChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(COLLAPSED_EVENT, onChange);
    window.removeEventListener("storage", onStorage);
  };
}

function setCollapsed(collapsed: boolean) {
  try {
    if (collapsed) localStorage.setItem(COLLAPSED_KEY, "1");
    else localStorage.removeItem(COLLAPSED_KEY);
  } catch {
    // Private mode and the like: not remembered.
  }
  window.dispatchEvent(new Event(COLLAPSED_EVENT));
}

// The editor's headings, following its changes. The body only gets into the
// editor when BlockNoteView (a child) mounts it: after the first render, and
// before an effect here could listen (useEditorChange would miss it, and a
// page nobody changes would show no headings). useSyncExternalStore reads
// the headings again once it listens.
function useHeadings(editor: BlockNoteEditor): TocHeading[] {
  const store = useMemo(() => headingStore(editor), [editor]);
  return useSyncExternalStore(store.subscribe, store.read);
}

function headingStore(editor: BlockNoteEditor) {
  // Kept until the document changes (reading has to return the same array).
  let doc: unknown = null;
  let headings: TocHeading[] = [];
  return {
    subscribe: (changed: () => void) => editor.onChange(() => changed()),
    read: () => {
      const current = editor.prosemirrorState.doc;
      if (current !== doc) {
        doc = current;
        headings = tocHeadings(editor.document);
      }
      return headings;
    },
  };
}

function PageToc({ editor, headings, collapsed }: { editor: BlockNoteEditor; headings: TocHeading[]; collapsed: boolean }) {
  const t = useTranslations("editor.toc");

  if (collapsed) {
    return (
      <nav className={styles.tocCollapsed} aria-label={t("label")} data-ui="PageToc">
        <button
          type="button"
          className={styles.toggleButton}
          data-ui="PageToc.expandButton"
          aria-label={t("expand")}
          title={t("expand")}
          aria-expanded={false}
          onClick={() => setCollapsed(false)}
        >
          <Icon name="bulletList" size={18} />
        </button>
      </nav>
    );
  }
  return <PageTocList editor={editor} headings={headings} />;
}

function PageTocList({ editor, headings }: { editor: BlockNoteEditor; headings: TocHeading[] }) {
  const t = useTranslations("editor.toc");
  const current = useCurrentHeading(editor, headings);

  const jump = (id: string) => {
    blockElement(editor, id)?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  return (
    <nav className={styles.toc} aria-label={t("label")} data-ui="PageToc">
      <div className={styles.titleRow}>
        <div className={styles.title}>{t("label")}</div>
        <button
          type="button"
          className={styles.toggleButton}
          data-ui="PageToc.collapseButton"
          aria-label={t("collapse")}
          title={t("collapse")}
          aria-expanded
          onClick={() => setCollapsed(true)}
        >
          <svg viewBox="0 0 20 20" width="16" height="16" aria-hidden>
            <path d="M8 6l4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      </div>
      <div role="list">
        {headings.map((h) => (
          <div key={h.id} role="listitem" style={{ paddingLeft: `${(h.level - 2) * 12}px` }}>
            <a
              href={`#${h.id}`}
              className={h.id === current ? styles.linkCurrent : styles.link}
              aria-current={h.id === current ? "location" : undefined}
              data-ui="PageToc.headingLink"
              data-id={h.id}
              data-level={h.level}
              onClick={(e) => {
                e.preventDefault();
                jump(h.id);
              }}
            >
              {h.text}
            </a>
          </div>
        ))}
      </div>
    </nav>
  );
}

function blockElement(editor: BlockNoteEditor, id: string): Element | null | undefined {
  return editor.domElement?.querySelector(`:is(.bn-block-outer, .kn-grid-table)[data-id="${CSS.escape(id)}"]`);
}

// The heading being read: the last one whose top has passed the top of the
// window (under the page's sticky bar), or the first one before that. At the
// bottom of the page (where the last headings can't scroll up that far): the
// last one in the window.
function useCurrentHeading(editor: BlockNoteEditor, headings: TocHeading[]): string | null {
  const [current, setCurrent] = useState<string | null>(null);
  useEffect(() => {
    let frame = 0;
    const measure = () => {
      frame = 0;
      const atBottom = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2;
      let found: string | null = headings[0]?.id ?? null;
      for (const h of headings) {
        const el = blockElement(editor, h.id);
        // Not on the page (in a closed toggle): its box reads as at the top
        // of the window, and it would stay the one being read.
        if (!el || el.getClientRects().length === 0) continue;
        const top = el.getBoundingClientRect().top;
        if (top <= 96 || (atBottom && top < window.innerHeight)) found = h.id;
      }
      setCurrent(found);
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    measure();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    // A toggle opened or closed moves the headings without a scroll.
    const resize = new ResizeObserver(schedule);
    if (editor.domElement) resize.observe(editor.domElement);
    return () => {
      resize.disconnect();
      if (frame) cancelAnimationFrame(frame);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
    };
  }, [editor, headings]);
  return current;
}
