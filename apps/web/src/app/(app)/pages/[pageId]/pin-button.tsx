"use client";

import { useTranslations } from "next-intl";
import { Icon } from "@/components/icons";
import { usePagePin } from "@/components/use-page-pin";
import styles from "./page-view.module.css";

// Pin / Pinned, beside Follow: a pinned page is listed at the top of the
// user's own sidebar.
export function PinButton({ pageId, pinned }: { pageId: string; pinned: boolean }) {
  const t = useTranslations("pins");
  const { pending, setPin } = usePagePin();
  return (
    <button
      type="button"
      className={[styles.share, styles.pin, pinned && styles.following].filter(Boolean).join(" ")}
      aria-pressed={pinned}
      aria-label={pinned ? t("pinned") : t("pin")}
      title={pinned ? t("unpin") : t("pinHint")}
      disabled={pending}
      data-ui="PageView.pinButton"
      onClick={() => setPin(pageId, !pinned)}
    >
      <Icon name={pinned ? "pinFilled" : "pin"} size={16} />
      <span className={styles.pinLabel}>{pinned ? t("pinned") : t("pin")}</span>
    </button>
  );
}
