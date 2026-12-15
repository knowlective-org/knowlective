"use client";

import { useMemo } from "react";
import { resolveAppUrl } from "@/lib/base-path";
import * as Y from "yjs";
import { withCollaboration } from "@blocknote/core/yjs";
import { BlockNoteView } from "@blocknote/mantine";
import { useCreateBlockNote } from "@blocknote/react";
import "@blocknote/core/fonts/inter.css";
import "@blocknote/mantine/style.css";
import { PageEditorContext, type PageEditorContextValue } from "@/components/editor/page-context";
import { editorSchema } from "@/components/editor/schema";
import { useFilePaths } from "@/components/editor/file-paths";
import { useImageZoom } from "@/components/editor/image-zoom";
import { PageTocLayout } from "@/components/editor/page-toc";
import type { BlockNoteEditor } from "@blocknote/core";
import { useLocale } from "next-intl";
import { blockNoteDictionary } from "@/i18n/blocknote";
import { useDisplayTitle } from "@/i18n/use-display-title";
import { TITLE_FIELD } from "@/lib/page-title";
import styles from "@/components/collaborative-editor.module.css";

// A page's document (`state`: a base64 Yjs update), rendered read-only by the
// same editor and schema as the page, from a local Y.Doc that is never
// connected anywhere: no collaboration, no cursors, nobody's name. Used for a
// saved version (page history) and for a public page seen by someone not
// logged in. Child-page blocks fetch the page's current children (with the
// viewer's access), as on the page. `toc`: the table of contents on the right
// (page-toc.tsx), for the page itself (not a version's preview).
export function StaticDocument({ pageId, state, dataUi, toc = false }: { pageId: string; state: string; dataUi: string; toc?: boolean }) {
  const doc = useMemo(() => {
    const d = new Y.Doc();
    Y.applyUpdate(d, Uint8Array.from(atob(state), (c) => c.charCodeAt(0)));
    return d;
  }, [state]);
  const locale = useLocale();
  const displayTitle = useDisplayTitle();
  const editor = useCreateBlockNote(
    withCollaboration({
      schema: editorSchema,
      dictionary: blockNoteDictionary(locale),
      resolveFileUrl: async (url: string) => resolveAppUrl(url),
      collaboration: { fragment: doc.getXmlFragment("blocknote"), user: { name: "", color: "#000000" } },
    }),
    [doc, locale],
  );
  useFilePaths(editor);
  const imageZoom = useImageZoom(editor);
  const context = useMemo<PageEditorContextValue>(() => ({ pageId, userId: null, onChildrenChanged: () => () => {} }), [pageId]);

  return (
    <div data-ui={dataUi}>
      <div className={styles.title}>{displayTitle(doc.getText(TITLE_FIELD).toString())}</div>
      <PageEditorContext.Provider value={context}>
        {toc ? (
          <PageTocLayout editor={editor as unknown as BlockNoteEditor}>
            <BlockNoteView editor={editor} editable={false} theme="light" />
          </PageTocLayout>
        ) : (
          <BlockNoteView editor={editor} editable={false} theme="light" />
        )}
      </PageEditorContext.Provider>
      {imageZoom}
    </div>
  );
}
