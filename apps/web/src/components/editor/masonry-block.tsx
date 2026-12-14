"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { createReactBlockSpec } from "@blocknote/react";
import type { BlockNoteEditor, PartialBlock } from "@blocknote/core";
import { getUploadPolicy } from "@/app/(app)/actions";
import { showAlert } from "@/components/dialog";
import { Icon } from "@/components/icons";
import { showNotice } from "@/components/notice";
import { MASONRY_IMAGE_TYPES, MAX_MASONRY_COLUMNS, MIN_MASONRY_COLUMNS, masonryColumns, masonryImages } from "@/lib/masonry";
import { beginSaving } from "@/lib/saving-status";
import { UploadError, postFile } from "@/lib/upload-file";
import { isUploadAllowed, uploadRefusedMessage } from "@/lib/upload-types";
import { BLOCK_CONFIGS } from "./block-configs";
import { usePageEditor } from "./page-context";
import styles from "./masonry-block.module.css";

// Masonry: images in columns as wide as each other, each as wide as its
// column at its own aspect ratio, stacked without gaps (globals.css lays out
// the blocks nested under it). The block has no content of its own: the
// images are its children, BlockNote's image blocks, so they're moved,
// deleted, copied, cleaned up and searched like any image in a page. Images
// dropped on the block (on its images too) are uploaded as attachments of the
// page and added at its end, as are those chosen with its button.
export const masonryBlock = createReactBlockSpec(BLOCK_CONFIGS.masonry, {
  render: ({ block, editor }) => (
    <Masonry
      editor={editor as unknown as BlockNoteEditor}
      blockId={block.id}
      columns={masonryColumns(block.props.columns)}
      empty={block.children.length === 0}
    />
  ),
});

const COLUMN_CHOICES = Array.from({ length: MAX_MASONRY_COLUMNS - MIN_MASONRY_COLUMNS + 1 }, (_, i) => MIN_MASONRY_COLUMNS + i);

function Masonry({ editor, blockId, columns, empty }: { editor: BlockNoteEditor; blockId: string; columns: number; empty: boolean }) {
  const t = useTranslations("editor.masonry");
  const tRoot = useTranslations();
  const { pageId } = usePageEditor();
  const editable = editor.isEditable;
  const root = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [dropping, setDropping] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);

  // An image block added at the end of the block's images.
  const append = (image: PartialBlock) => {
    const block = editor.getBlock(blockId);
    if (!block) return false;
    const last = block.children[block.children.length - 1];
    if (last) editor.insertBlocks([image as never], last, "after");
    else editor.updateBlock(block, { children: [image as never] });
    return true;
  };

  // Uploaded one after another, each added as it's stored. Files that aren't
  // images shown in pages are left out; types the administrators don't allow
  // are refused, as on a paste.
  const addFiles = async (files: File[]) => {
    const images = masonryImages(files);
    if (images.length === 0) {
      if (files.length > 0) showNotice(t("imagesOnly"));
      return;
    }
    if (images.length < files.length) showNotice(t("imagesOnly"));
    const policy = await getUploadPolicy().catch(() => ({ enabled: true, extensions: [] as string[] }));
    if (!policy.enabled) return void showAlert(tRoot("files.errors.disabled"), { title: t("uploadRefused") });
    const done = beginSaving();
    setProgress({ done: 0, total: images.length });
    try {
      for (const [i, file] of images.entries()) {
        if (!isUploadAllowed(file.name, policy.extensions)) {
          await showAlert(uploadRefusedMessage(file.name, (key, values) => tRoot(`files.errors.${key}`, values)), { title: t("uploadRefused") });
        } else {
          try {
            const url = await postFile(pageId, file, t("uploadFailed"));
            // The block was deleted meanwhile: the rest isn't uploaded.
            if (!append({ type: "image", props: { url, name: file.name, showPreview: true } } as PartialBlock)) break;
          } catch (error) {
            await showAlert(error instanceof UploadError ? error.message : t("uploadFailed"), { title: t("uploadRefused") });
          }
        }
        setProgress({ done: i + 1, total: images.length });
      }
    } finally {
      done();
      setProgress(null);
    }
  };
  // The latest addFiles for the drop listeners, set after each render.
  const addRef = useRef(addFiles);
  useEffect(() => {
    addRef.current = addFiles;
  });

  // Drops of files anywhere on the block (BlockNote's element, around its
  // images too), on that element's own listeners: ahead of the editor, which
  // would otherwise put each file in a block of its own where it fell.
  // Blocks being moved (not files) are left to BlockNote.
  useEffect(() => {
    const host = root.current?.closest<HTMLElement>(".bn-block");
    if (!editable || !host) return;
    const withFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes("Files");
    const onOver = (e: DragEvent) => {
      if (!withFiles(e)) return;
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer!.dropEffect = "copy";
      setDropping(true);
    };
    const onLeave = (e: DragEvent) => {
      if (!host.contains(e.relatedTarget as Node | null)) setDropping(false);
    };
    const onDrop = (e: DragEvent) => {
      if (!withFiles(e)) return;
      e.preventDefault();
      e.stopPropagation();
      setDropping(false);
      void addRef.current(Array.from(e.dataTransfer!.files));
    };
    host.addEventListener("dragover", onOver, true);
    host.addEventListener("dragleave", onLeave, true);
    host.addEventListener("drop", onDrop, true);
    return () => {
      host.removeEventListener("dragover", onOver, true);
      host.removeEventListener("dragleave", onLeave, true);
      host.removeEventListener("drop", onDrop, true);
    };
  }, [editable]);

  const setColumns = (value: number) => {
    const block = editor.getBlock(blockId);
    if (block) editor.updateBlock(block, { props: { columns: value } as never });
  };

  // For viewers only the images (nothing while there are none).
  if (!editable) return <div ref={root} className={styles.viewer} data-masonry-columns={columns} data-ui="MasonryBlock" />;

  return (
    <div
      ref={root}
      className={styles.masonry}
      contentEditable={false}
      data-masonry-columns={columns}
      data-dropping={dropping || undefined}
      data-ui="MasonryBlock"
    >
      <div className={styles.header}>
        <span className={styles.label}>
          <Icon name="image" size={16} />
          {t("label")}
        </span>
        <button
          type="button"
          className={styles.button}
          disabled={!!progress}
          onClick={() => fileInput.current?.click()}
          data-ui="MasonryBlock.addButton"
        >
          {t("add")}
        </button>
        <input
          ref={fileInput}
          type="file"
          accept={MASONRY_IMAGE_TYPES.join(",")}
          multiple
          hidden
          data-ui="MasonryBlock.fileInput"
          onChange={(e) => {
            const files = Array.from(e.currentTarget.files ?? []);
            e.currentTarget.value = "";
            void addFiles(files);
          }}
        />
        {progress && (
          <span className={styles.status} role="status" data-ui="MasonryBlock.status">
            {t("uploading", { done: progress.done, total: progress.total })}
          </span>
        )}
        <label className={styles.columns}>
          {t("columns")}
          <select
            value={columns}
            onChange={(e) => setColumns(Number(e.target.value))}
            data-ui="MasonryBlock.columnsSelect"
          >
            {COLUMN_CHOICES.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
      </div>
      {empty && (
        <div className={styles.dropZone} data-ui="MasonryBlock.dropZone">
          {t("dropHint")}
        </div>
      )}
    </div>
  );
}
