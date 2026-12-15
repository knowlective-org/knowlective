"use client";

import { useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Pagination } from "@/components/pagination";
import styles from "@/styles/ui.module.css";

// Rows per page in the admin console's long lists.
export const ADMIN_PAGE_SIZE = 20;

export type FilteredRow = {
  id: string;
  // What the name filter matches (e.g. a user's name and email address).
  text: string;
  row: ReactNode;
};

// Folded for matching: NFKC (full and half width alike) and lower case.
const fold = (s: string) => s.normalize("NFKC").toLowerCase();

// A table of the admin console (the users, the groups) filtered by name and
// paged in the browser: every row is already on the page (rendered by the
// server), so neither the filter nor the pages navigate. For an auditor
// (`readOnly`) only the rows' controls are disabled: put it outside
// AdminReadOnly's disabled part (its `before` / `after`), or the filter and
// the pages would be disabled too.
export function FilteredTable({
  head,
  rows,
  label,
  readOnly = false,
}: {
  head: ReactNode;
  rows: FilteredRow[];
  // What is listed, for the pages' label.
  label: string;
  readOnly?: boolean;
}) {
  const t = useTranslations("admin.common");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const words = fold(query).split(/\s+/).filter(Boolean);
  const shown = words.length ? rows.filter((r) => words.every((w) => fold(r.text).includes(w))) : rows;
  const pageCount = Math.max(1, Math.ceil(shown.length / ADMIN_PAGE_SIZE));
  const current = Math.min(page, pageCount);
  const slice = shown.slice((current - 1) * ADMIN_PAGE_SIZE, current * ADMIN_PAGE_SIZE);

  return (
    <div data-ui="FilteredTable">
      <input
        type="search"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setPage(1);
        }}
        placeholder={t("filterPlaceholder")}
        aria-label={t("filterPlaceholder")}
        className={styles.field}
        style={{ maxWidth: 320, marginTop: 0, marginBottom: 12 }}
        data-ui="FilteredTable.filterInput"
      />
      <fieldset disabled={readOnly} className={styles.readOnly} data-ui="FilteredTable.rows">
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>{head}</thead>
            <tbody>{slice.map((r) => r.row)}</tbody>
          </table>
        </div>
      </fieldset>
      <p className={styles.note} style={{ marginTop: 8 }} data-ui="FilteredTable.status">
        {words.length ? t("filterCount", { shown: shown.length, total: rows.length }) : t("totalCount", { total: rows.length })}
      </p>
      {shown.length === 0 && words.length > 0 && (
        <p className={styles.note} data-ui="FilteredTable.empty">
          {t("filterEmpty")}
        </p>
      )}
      <Pagination page={current} pageCount={pageCount} onSelect={setPage} label={label} />
    </div>
  );
}
