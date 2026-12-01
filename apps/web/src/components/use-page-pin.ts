import { useTranslations } from "next-intl";
import { useTransition } from "react";
import { setPagePin } from "@/app/(app)/pin-actions";
import { showAlert } from "./dialog";

// Pinning a page in one's own sidebar. `pending` until it shows: the action's
// response brings the screen with the new list.
export function usePagePin(): { pending: boolean; setPin: (pageId: string, pin: boolean) => void } {
  const t = useTranslations("pins");
  const [pending, startTransition] = useTransition();
  const setPin = (pageId: string, pin: boolean) =>
    startTransition(async () => {
      const result = await setPagePin(pageId, pin).catch(() => ({ error: t("failed") }));
      if (result.error) void showAlert(result.error);
    });
  return { pending, setPin };
}
