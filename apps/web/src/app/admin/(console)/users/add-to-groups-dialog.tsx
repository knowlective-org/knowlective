"use client";

import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import dialog from "@/components/dialog.module.css";
import styles from "@/styles/ui.module.css";
import { type GroupChoice, addUserToGroups, loadGroupChoices } from "../groups/actions";
import list from "./add-to-groups-dialog.module.css";

// Folded for matching: NFKC (full and half width alike) and lower case.
const fold = (s: string) => s.normalize("NFKC").toLowerCase();

// Adding one user to groups, from the users list's row menu: the groups they
// aren't in yet, with a filter by name, several ticked and added at once.
export function AddToGroupsDialog({ userId, who, onClose }: { userId: string; who: string; onClose: () => void }) {
  const t = useTranslations("admin");
  const tc = useTranslations("common");
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [groups, setGroups] = useState<GroupChoice[] | null>(null);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    ref.current?.showModal();
  }, []);

  useEffect(() => {
    let stale = false;
    loadGroupChoices(userId)
      .then((choices) => {
        if (!stale) setGroups(choices);
      })
      .catch(() => {
        if (!stale) setError(t("users.addToGroups.loadFailed"));
      });
    return () => {
      stale = true;
    };
  }, [userId, t]);

  const words = fold(query).split(/\s+/).filter(Boolean);
  const shown = (groups ?? []).filter((g) => words.every((w) => fold(g.name).includes(w)));

  const toggle = (id: string) => {
    setError("");
    setPicked((ids) => {
      const next = new Set(ids);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  };

  const submit = () =>
    startTransition(async () => {
      try {
        const result = await addUserToGroups(userId, [...picked]);
        if (result.error) setError(result.error);
        else onClose();
      } catch {
        setError(t("users.addToGroups.addFailed"));
      }
    });

  // In <body>: outside the table's cell and its styles.
  return createPortal(
    <dialog
      ref={ref}
      className={dialog.dialog}
      data-ui="AddToGroupsDialog"
      aria-labelledby={titleId}
      onClose={onClose}
      onMouseDown={(e) => {
        // Beside the dialog (its body covers the inside).
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <form
        className={dialog.body}
        data-ui="AddToGroupsDialog.form"
        onSubmit={(e) => {
          e.preventDefault();
          if (picked.size > 0 && !pending) submit();
        }}
      >
        <h2 id={titleId} className={dialog.title}>
          {t("users.addToGroups.title", { who })}
        </h2>
        {groups === null ? (
          !error && (
            <p className={styles.note} data-ui="AddToGroupsDialog.status">
              {t("users.addToGroups.loading")}
            </p>
          )
        ) : groups.length === 0 ? (
          <p className={styles.note} data-ui="AddToGroupsDialog.status">
            {t("users.addToGroups.none")}
          </p>
        ) : (
          <>
            <input
              type="search"
              className={styles.field}
              value={query}
              placeholder={t("common.filterPlaceholder")}
              aria-label={t("common.filterPlaceholder")}
              onChange={(e) => setQuery(e.target.value)}
              // Enter here isn't "add": what's ticked may be filtered out of sight.
              onKeyDown={(e) => {
                if (e.key === "Enter") e.preventDefault();
              }}
              autoFocus
              data-ui="AddToGroupsDialog.filterInput"
            />
            {shown.length === 0 ? (
              <p className={styles.note} data-ui="AddToGroupsDialog.empty">
                {t("common.filterEmpty")}
              </p>
            ) : (
              <div className={list.list} role="group" aria-labelledby={titleId}>
                {shown.map((g) => (
                  <label key={g.id} className={list.item} data-ui="AddToGroupsDialog.groupItem" data-id={g.id}>
                    <input
                      type="checkbox"
                      checked={picked.has(g.id)}
                      onChange={() => toggle(g.id)}
                      data-ui="AddToGroupsDialog.groupCheckbox"
                      data-id={g.id}
                    />
                    <span>
                      {g.name}
                      {g.description && <span className={styles.note}> — {g.description}</span>}
                    </span>
                  </label>
                ))}
              </div>
            )}
          </>
        )}
        <p aria-live="polite" className={styles.error} style={{ margin: 0 }} data-ui="AddToGroupsDialog.error">
          {error}
        </p>
        <div className={dialog.actions}>
          <button type="button" className={styles.buttonSecondary} onClick={onClose} data-ui="AddToGroupsDialog.cancelButton">
            {tc("cancel")}
          </button>
          <button type="submit" className={styles.button} disabled={pending || picked.size === 0} data-ui="AddToGroupsDialog.submitButton">
            {pending ? t("groups.adding") : t("users.addToGroups.submit", { count: picked.size })}
          </button>
        </div>
      </form>
    </dialog>,
    document.body,
  );
}
