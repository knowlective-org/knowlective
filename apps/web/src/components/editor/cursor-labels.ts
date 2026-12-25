import { createExtension } from "@blocknote/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { cursorLabelPlace } from "@/lib/cursor-label";

// Keeps the names on other people's cursors in view: near the right edge of
// what scrolls sideways (a table, an extended table, a column) or of the
// window, a name goes on its cursor's left (lib/cursor-label.ts; the style:
// globals.css). BlockNote keeps one element per person and moves it, so the
// side is chosen again whenever the editor updates, scrolls or is resized.

// The part of the window the element can be seen in, sideways.
function visibleRange(el: HTMLElement): { left: number; right: number } {
  let left = 0;
  let right = document.documentElement.clientWidth;
  for (let e = el.parentElement; e && e !== document.body; e = e.parentElement) {
    if (getComputedStyle(e).overflowX === "visible") continue;
    const start = e.getBoundingClientRect().left + e.clientLeft;
    left = Math.max(left, start);
    right = Math.min(right, start + e.clientWidth);
  }
  return { left, right };
}

function placeLabels(root: HTMLElement) {
  const labels = Array.from(root.querySelectorAll<HTMLElement>(".bn-collaboration-cursor__label"));
  // Its own width first: without the last cut.
  for (const label of labels) label.style.maxWidth = "";
  const places = labels.map((label) => {
    const caret = label.parentElement;
    if (!caret) return null;
    const { left, right } = visibleRange(caret);
    return cursorLabelPlace(caret.getBoundingClientRect().left, label.offsetWidth, left, right);
  });
  labels.forEach((label, i) => {
    const place = places[i];
    if (!place) return;
    label.dataset.side = place.side;
    if (place.maxWidth !== null) label.style.maxWidth = `${place.maxWidth}px`;
  });
}

export const cursorLabels = createExtension({
  key: "knowlective-cursor-labels",
  prosemirrorPlugins: [
    new Plugin({
      key: new PluginKey("knowlective-cursor-labels"),
      view(view) {
        let frame = 0;
        const schedule = () => {
          if (frame) return;
          frame = requestAnimationFrame(() => {
            frame = 0;
            placeLabels(view.dom);
          });
        };
        const resized = new ResizeObserver(schedule);
        resized.observe(view.dom);
        // Captured: scrolling doesn't bubble.
        view.dom.addEventListener("scroll", schedule, { capture: true, passive: true });
        schedule();
        return {
          update: schedule,
          destroy() {
            cancelAnimationFrame(frame);
            resized.disconnect();
            view.dom.removeEventListener("scroll", schedule, { capture: true });
          },
        };
      },
    }),
  ],
});
