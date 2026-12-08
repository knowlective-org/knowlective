// The "+" on a table's borders: pointing at the line between two rows (or
// columns) shows a "+" at its start (the left end of a row's line, the top
// end of a column's), with the line marked; clicking it adds a row (or a
// column) there. For the extended table (grid-table-block.ts) and the child
// page table (child-table-block.tsx): each says where its lines are, in
// window coordinates, and what a click does. The menus' "add row / column"
// stay, for the keyboard and touch screens (there is no pointing there).
// No framework: plain DOM, on top of the table (`host`, positioned).

export type BorderLine = { at: number; pos: number };
export type BorderTarget = { kind: "row" | "column"; at: number };

export type BorderInsertOptions = {
  host: HTMLElement;
  // The table's rows and cells: the lines run across it.
  area: () => HTMLElement | null;
  // What's visible of it (a scrolling container): lines outside aren't offered.
  clip?: () => HTMLElement | null;
  // The lines between rows (their y) and between columns (their x), each
  // with where a row or column added there goes. Empty: none offered.
  rows: () => BorderLine[];
  columns: () => BorderLine[];
  labels: { row: string; column: string };
  uiName: string;
  onInsert: (target: BorderTarget, button: HTMLElement) => void;
};

// How near the line the pointer has to be (px), and how far outside the
// table the start of a line reaches (where the "+" shows).
const NEAR = 5;
const MARGIN = 14;

export class BorderInsert {
  readonly el: HTMLElement;
  private button: HTMLButtonElement;
  private line: HTMLElement;
  private target: BorderTarget | null = null;
  private hideTimer = 0;

  constructor(private options: BorderInsertOptions) {
    this.el = document.createElement("div");
    this.el.className = "kn-border-insert";
    this.el.contentEditable = "false";
    this.line = document.createElement("div");
    this.line.className = "kn-border-insert-line";
    this.button = document.createElement("button");
    this.button.type = "button";
    this.button.className = "kn-border-insert-button";
    this.button.textContent = "+";
    this.button.addEventListener("pointerdown", (event) => {
      // Not into the editor (it would move the selection there).
      event.preventDefault();
      event.stopPropagation();
    });
    this.button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      const target = this.target;
      this.hide();
      if (target) options.onInsert(target, this.button);
    });
    this.button.addEventListener("pointerenter", () => window.clearTimeout(this.hideTimer));
    this.button.addEventListener("pointerleave", () => this.hideSoon());
    this.el.append(this.line, this.button);
    this.el.hidden = true;
    options.host.append(this.el);
    options.host.addEventListener("pointermove", this.onMove);
    options.host.addEventListener("pointerleave", this.onLeave);
  }

  contains(node: Node | null): boolean {
    return !!node && this.el.contains(node);
  }

  destroy() {
    window.clearTimeout(this.hideTimer);
    this.options.host.removeEventListener("pointermove", this.onMove);
    this.options.host.removeEventListener("pointerleave", this.onLeave);
    this.el.remove();
  }

  private onLeave = () => this.hideSoon();

  private onMove = (event: PointerEvent) => {
    // Touch has no pointing: the menus add rows and columns there.
    if (event.pointerType === "touch" || event.buttons !== 0) return;
    if (this.el.contains(event.target as Node)) return;
    const found = this.find(event.clientX, event.clientY);
    if (found) this.show(found.target, found.line);
    else this.hideSoon();
  };

  // The nearest line to the point, if near enough.
  private find(x: number, y: number): { target: BorderTarget; line: DOMRect } | null {
    const area = this.options.area()?.getBoundingClientRect();
    if (!area || area.width === 0) return null;
    const clip = this.options.clip?.()?.getBoundingClientRect() ?? area;
    const left = Math.max(area.left, clip.left);
    const right = Math.min(area.right, clip.right);
    let best: { target: BorderTarget; line: DOMRect; distance: number } | null = null;
    if (x >= left - MARGIN && x <= right) {
      for (const line of this.options.rows()) {
        const distance = Math.abs(y - line.pos);
        if (distance <= NEAR && (!best || distance < best.distance)) {
          best = { target: { kind: "row", at: line.at }, line: new DOMRect(left, line.pos, right - left, 0), distance };
        }
      }
    }
    if (y >= area.top - MARGIN && y <= area.bottom) {
      for (const line of this.options.columns()) {
        if (line.pos < left - 1 || line.pos > right + 1) continue;
        const distance = Math.abs(x - line.pos);
        if (distance <= NEAR && (!best || distance < best.distance)) {
          best = { target: { kind: "column", at: line.at }, line: new DOMRect(line.pos, area.top, 0, area.height), distance };
        }
      }
    }
    return best && { target: best.target, line: best.line };
  }

  private show(target: BorderTarget, line: DOMRect) {
    window.clearTimeout(this.hideTimer);
    this.target = target;
    const host = this.options.host.getBoundingClientRect();
    const x = line.left - host.left;
    const y = line.top - host.top;
    const row = target.kind === "row";
    this.el.dataset.kind = target.kind;
    this.line.style.cssText = row
      ? `left:${x}px;top:${y - 1}px;width:${line.width}px;height:2px`
      : `left:${x - 1}px;top:${y}px;width:2px;height:${line.height}px`;
    // At the line's start: the left end of a row's, the top end of a column's.
    this.button.style.left = `${x}px`;
    this.button.style.top = `${y}px`;
    const label = row ? this.options.labels.row : this.options.labels.column;
    this.button.title = label;
    this.button.setAttribute("aria-label", label);
    this.button.dataset.ui = `${this.options.uiName}.${row ? "insertRowButton" : "insertColumnButton"}`;
    this.button.dataset.at = String(target.at);
    this.el.hidden = false;
  }

  private hideSoon() {
    window.clearTimeout(this.hideTimer);
    // A moment, to reach the "+" from the line.
    this.hideTimer = window.setTimeout(() => this.hide(), 250);
  }

  private hide() {
    window.clearTimeout(this.hideTimer);
    this.target = null;
    this.el.hidden = true;
  }
}

// The lines of a table drawn as rows of cells: between the rows (and at the
// top and bottom), and between the cells of `cellsRow` (and at its ends).
// `rowIndex` gives a row's place (as rows are counted where they're added).
export function rowLines(rows: HTMLElement[], rowIndex: (row: HTMLElement, i: number) => number): BorderLine[] {
  const lines: BorderLine[] = [];
  rows.forEach((row, i) => {
    const r = row.getBoundingClientRect();
    if (r.height === 0) return;
    const at = rowIndex(row, i);
    if (!lines.length) lines.push({ at, pos: r.top });
    lines.push({ at: at + 1, pos: r.bottom });
  });
  return lines;
}
