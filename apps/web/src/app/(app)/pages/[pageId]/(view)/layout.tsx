import { notFound, redirect } from "next/navigation";
import { connection } from "next/server";
import { prisma } from "@/lib/db";
import { loadDeck } from "@/lib/presentation-data";
import { shortcutTarget } from "@/lib/shortcuts";
import { pageUnavailable } from "@/lib/page-unavailable";
import { loadPage } from "./load-page";

// Turns the viewer away before anything of the page is sent: a page they
// can't open sends someone logged in to "/" with a notice (lib/page-
// unavailable.ts; the same for every reason, so it doesn't tell which pages
// exist), someone not logged in to the login screen (unless the page is
// public; a 404 for a shortcut or slide they don't get), and a shortcut
// sends them to its page. It's here, not
// in page.tsx, so that a loading.tsx in this folder (there's none now: the
// loading overlay was taken out) wouldn't break it: once that's shown the
// response has begun, and a 404 or a redirect from the page would come as 200
// (the not-found screen, a redirect in the browser). A layout of the same
// folder is outside it.
export default async function PageGate({ children, params }: LayoutProps<"/pages/[pageId]">) {
  await connection();
  const { user, page } = await loadPage((await params).pageId);
  // Typed so that calling it narrows (it never returns).
  const unavailable: () => never = () => (user ? pageUnavailable() : notFound());
  if (!page) unavailable();
  // A shortcut opens its target, if the viewer can open that (their own
  // access to it, not the shortcut's); otherwise there's nothing here.
  if (page.kind === "SHORTCUT") {
    const target = await shortcutTarget(user?.id ?? null, page.shortcutTargetId);
    if (!target) unavailable();
    redirect(`/pages/${target}`);
  }
  // A slide isn't a page of its own: it opens in its presentation, if the
  // viewer gets it there (someone not logged in doesn't get a hidden one).
  if (page.kind === "SLIDE") {
    const slide = await prisma.page.findUnique({ where: { id: page.id }, select: { parentId: true } });
    const deck = await loadDeck(user?.id ?? null, slide?.parentId);
    if (!deck?.slides.some((s) => s.id === page.id)) unavailable();
    redirect(`/pages/${deck.id}?slide=${encodeURIComponent(page.id)}`);
  }
  return children;
}
