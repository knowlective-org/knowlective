"use client";

import { useEffect, useRef } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { showAlert } from "@/components/dialog";
import { NOTICE_PARAM, isNotice } from "@/lib/page-notice";

// Shows the notice a redirect brought in the address (lib/page-notice.ts):
// once, in a dialog, after taking it out of the address (so going back or
// reloading doesn't show it again). Only known codes, with text of their own.
export function PageNotice() {
  const params = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const t = useTranslations("pageErrors");
  const shown = useRef<string | null>(null);
  const notice = params.get(NOTICE_PARAM);

  useEffect(() => {
    if (!notice) return;
    const rest = new URLSearchParams(params.toString());
    rest.delete(NOTICE_PARAM);
    const query = rest.toString();
    router.replace(`${pathname}${query ? `?${query}` : ""}`, { scroll: false });
    if (!isNotice(notice) || shown.current === notice) return;
    shown.current = notice;
    void showAlert(t("unavailable"), { title: t("unavailableTitle") });
  }, [notice, params, pathname, router, t]);
  return null;
}
