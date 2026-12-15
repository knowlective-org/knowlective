import { getTranslations } from "next-intl/server";
import styles from "@/styles/ui.module.css";

// An admin page as an auditor sees it (requireAdminView()'s `readOnly`):
// every control disabled, under a note saying so. Not what keeps them from
// changing anything — every Server Action refuses them (requireAdmin()).
// `before` / `after` go outside the disabled part, for what must still work
// for them (a list's filter and pages: FilteredTable disables its own rows).
export async function AdminReadOnly({
  readOnly,
  before,
  after,
  children,
}: {
  readOnly: boolean;
  before?: React.ReactNode;
  after?: React.ReactNode;
  children: React.ReactNode;
}) {
  if (!readOnly)
    return (
      <>
        {before}
        {children}
        {after}
      </>
    );
  const t = await getTranslations("admin.auditorView");
  return (
    <>
      <p className={styles.readOnlyNote} role="status" data-ui="AdminReadOnly.status">
        {t("note")}
      </p>
      {before}
      <fieldset disabled className={styles.readOnly} data-ui="AdminReadOnly">
        {children}
      </fieldset>
      {after}
    </>
  );
}
