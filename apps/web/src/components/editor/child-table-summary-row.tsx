"use client";

import { useFormatter, useTranslations } from "next-intl";
import { type CSSProperties, useEffect, useRef, useState } from "react";
import { MAX_CRITERIA_LENGTH, SUMMARY_FUNCTIONS, type SummaryFunction, roundSummary } from "./grid-summary";
import { type ChildSummary, type ChildSummarySpec, childSummaryValue } from "@/lib/child-table-summary";
import type { ChildTableRow } from "@/lib/page-property-types";
import type { ColumnView } from "./child-filter";
import styles from "./child-blocks.module.css";

// The child page table's summary row (lib/child-table-summary.ts), under the
// rows: each shown column's value, worked out from the rows shown (a filter's
// hidden rows left out), as the extended table's. An editor clicks a column's
// cell to choose what it shows. Masked columns have none (their values are
// only opened in the browser, by passphrase).
export function SummaryRow({
  columns,
  rangeColumns,
  specs,
  rows,
  text,
  editable,
  onChange,
}: {
  // The columns shown, the title first.
  columns: ColumnView[];
  // The columns SUMIF's condition can be on.
  rangeColumns: ColumnView[];
  specs: ChildSummary;
  rows: ChildTableRow[];
  text: (row: ChildTableRow, key: string) => string;
  editable: boolean;
  onChange: (specs: ChildSummary) => void;
}) {
  const t = useTranslations("editor.gridTable");
  const format = useFormatter();
  const [open, setOpen] = useState<string | null>(null);
  const exists = (key: string) => rangeColumns.some((c) => c.key === key);
  return (
    <div className={`${styles.tr} ${styles.summaryRow}`} role="row" data-ui="ChildTableBlock.summaryRow">
      {columns.map((c, i) => {
        const spec = specs[c.key] ?? null;
        const masked = c.custom?.type === "MASKED";
        const value = spec && !masked ? childSummaryValue(spec, c.key, rows, text, exists) : null;
        const content = (
          <>
            <span className={styles.summaryFn}>
              {spec && !masked ? t(`summaryFunctions.${spec.fn}`) + (spec.criteria ? ` ${spec.criteria}` : "") : i === 0 ? t("summaryLabel") : ""}
            </span>
            <span className={styles.summaryValue} data-ui="ChildTableBlock.summaryValue">
              {spec && !masked ? (value === null ? "–" : format.number(roundSummary(value), { maximumFractionDigits: 4 })) : ""}
            </span>
          </>
        );
        return (
          <div key={c.key} role="cell" className={styles.summaryCell} data-ui="ChildTableBlock.summaryCell" data-col-key={c.key}>
            {editable && !masked ? (
              <SummaryMenu
                open={open === c.key}
                onOpenChange={(o) => setOpen(o ? c.key : null)}
                column={c}
                rangeColumns={rangeColumns}
                spec={spec}
                onApply={(next) => {
                  const out = { ...specs };
                  if (next) out[c.key] = next;
                  else delete out[c.key];
                  onChange(out);
                  setOpen(null);
                }}
              >
                {content}
              </SummaryMenu>
            ) : (
              <span className={styles.summaryShown}>{content}</span>
            )}
          </div>
        );
      })}
    </div>
  );
}

// A column's summary menu: what it shows, and the condition for COUNTIF /
// SUMIF (and SUMIF's condition column). Over the page (fixed), so the
// table's scrolling doesn't cut it off.
function SummaryMenu({
  open,
  onOpenChange,
  column,
  rangeColumns,
  spec,
  onApply,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  column: ColumnView;
  rangeColumns: ColumnView[];
  spec: ChildSummarySpec | null;
  onApply: (spec: ChildSummarySpec | null) => void;
  children: React.ReactNode;
}) {
  const t = useTranslations("editor.gridTable");
  const ref = useRef<HTMLSpanElement>(null);
  const [position, setPosition] = useState<CSSProperties>({});
  const [fn, setFn] = useState<SummaryFunction | "">(spec?.fn ?? "");
  const [criteria, setCriteria] = useState(spec?.criteria ?? "");
  const [range, setRange] = useState(spec?.range ?? column.key);
  useEffect(() => {
    if (!open) return;
    const place = () => {
      const rect = ref.current?.getBoundingClientRect();
      if (rect) setPosition({ top: rect.bottom + 4, left: Math.max(8, Math.min(rect.left, window.innerWidth - 300)) });
    };
    place();
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) onOpenChange(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onOpenChange(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [open, onOpenChange]);
  const toggle = () => {
    if (!open) {
      // Opened afresh: what's saved now.
      setFn(spec?.fn ?? "");
      setCriteria(spec?.criteria ?? "");
      setRange(spec?.range ?? column.key);
    }
    onOpenChange(!open);
  };
  return (
    <span className={styles.summaryAnchor} ref={ref}>
      <button
        type="button"
        className={styles.summaryButton}
        title={t("summaryMenu")}
        aria-expanded={open}
        onClick={toggle}
        data-ui="ChildTableBlock.summaryButton"
      >
        {children}
      </button>
      {open && (
        <form
          className={`${styles.popover} ${styles.summaryMenu}`}
          style={position}
          aria-label={t("summaryMenu")}
          data-ui="ChildTableBlock.summaryMenu"
          onSubmit={(e) => {
            e.preventDefault();
            onApply(
              fn === ""
                ? null
                : {
                    fn,
                    ...(fn === "countif" || fn === "sumif" ? { criteria: criteria.slice(0, MAX_CRITERIA_LENGTH) } : {}),
                    ...(fn === "sumif" && range !== column.key ? { range } : {}),
                  },
            );
          }}
        >
          <select
            value={fn}
            onChange={(e) => setFn(e.target.value as SummaryFunction | "")}
            aria-label={t("summaryMenu")}
            autoFocus
            data-ui="ChildTableBlock.summaryFunctionSelect"
          >
            <option value="">{t("summaryNone")}</option>
            {SUMMARY_FUNCTIONS.map((f) => (
              <option key={f} value={f}>
                {t(`summaryFunctions.${f}`)}
              </option>
            ))}
          </select>
          {(fn === "countif" || fn === "sumif") && (
            <label className={styles.summaryField}>
              {t("summaryCriteria")}
              <input
                value={criteria}
                maxLength={MAX_CRITERIA_LENGTH}
                placeholder={t("summaryCriteriaHint")}
                title={t("summaryCriteriaHint")}
                onChange={(e) => setCriteria(e.target.value)}
                data-ui="ChildTableBlock.summaryCriteriaInput"
              />
            </label>
          )}
          {fn === "sumif" && (
            <label className={styles.summaryField}>
              {t("summaryRange")}
              <select value={range} onChange={(e) => setRange(e.target.value)} data-ui="ChildTableBlock.summaryRangeSelect">
                {rangeColumns.map((c) => (
                  <option key={c.key} value={c.key}>
                    {c.key === column.key ? t("summaryThisColumn") : c.label}
                  </option>
                ))}
              </select>
            </label>
          )}
          <button type="submit" className={styles.toolButton} data-ui="ChildTableBlock.summaryApplyButton">
            {t("summaryApply")}
          </button>
        </form>
      )}
    </span>
  );
}
