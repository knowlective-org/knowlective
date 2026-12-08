import { redirect } from "next/navigation";
import { findAccessiblePage } from "@/lib/auth/pages";
import { shortcutTarget } from "@/lib/shortcuts";
import { PAGE_UNAVAILABLE, noticeSearch } from "@/lib/page-notice";

// A logged-in viewer who can't open a page (it doesn't exist, isn't theirs to
// see, is in the trash, or is a shortcut to such a page) goes to "/", which
// opens their usual page, and is told so there (components/page-notice.tsx).
// Every such case gets the very same answer, so it doesn't tell which pages
// exist. Someone not logged in still gets the login screen (or a 404), as
// before.
export function pageUnavailable(): never {
  redirect(`/${noticeSearch(PAGE_UNAVAILABLE)}`);
}

// Whether the page opens as a page for the viewer, as the page's gate
// ((view)/layout.tsx) decides: "/" sends people only to such a page (else a
// page that can't be opened would send them back to "/", and round again).
export async function opensForViewer(userId: string, pageId: string): Promise<boolean> {
  const page = await findAccessiblePage(userId, pageId);
  if (!page) return false;
  if (page.kind === "SHORTCUT") return (await shortcutTarget(userId, page.shortcutTargetId)) !== null;
  return true;
}
