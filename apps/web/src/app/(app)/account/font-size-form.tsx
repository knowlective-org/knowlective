"use client";

import { useTranslations } from "next-intl";
import { useActionState, useEffect, useLayoutEffect, useRef, useState } from "react";
import { StatusRow } from "@/components/status-row";
import { DEFAULT_FONT_SCALE, MAX_FONT_SCALE, MIN_FONT_SCALE, parseFontScale } from "@/lib/font-scale";
import { submitKeepingValues } from "@/lib/form-submit";
import styles from "@/styles/ui.module.css";
import { type FontScaleState, saveFontScale } from "./actions";
import own from "./font-size-form.module.css";

const show = (scale: number) => document.documentElement.style.setProperty("--font-scale", String(scale / 100));

// The user's text size (User.fontScale). The whole screen shows a size as
// it's chosen, before it's saved; leaving without saving goes back.
export function FontSizeForm({ scale: saved }: { scale: number }) {
  const [state, formAction, pending] = useActionState(saveFontScale, {} as FontScaleState);
  const t = useTranslations();
  // As typed; what can't be used (yet) leaves the size shown as it is.
  const [text, setText] = useState(String(saved));
  const [scale, setScale] = useState(saved);
  const formRef = useRef<HTMLFormElement>(null);
  const shownRef = useRef(saved);
  const savedRef = useRef(saved);

  const change = (value: string) => {
    setText(value);
    const next = parseFontScale(value);
    if (next !== null) setScale(next);
  };

  useLayoutEffect(() => {
    if (scale === shownRef.current) return;
    // The text above changes height too: the form stays where it is in the
    // window, under the pointer.
    const top = formRef.current?.getBoundingClientRect().top ?? 0;
    show(scale);
    shownRef.current = scale;
    window.scrollBy({ top: (formRef.current?.getBoundingClientRect().top ?? 0) - top, behavior: "instant" });
  }, [scale]);

  useEffect(() => {
    savedRef.current = saved;
  }, [saved]);
  useEffect(() => () => show(savedRef.current), []);

  return (
    <form
      ref={formRef}
      data-ui="FontSizeForm"
      action={formAction}
      onSubmit={submitKeepingValues(formAction)}
      className={styles.form}
    >
      <div className={own.controls}>
        <input
          type="range"
          min={MIN_FONT_SCALE}
          max={MAX_FONT_SCALE}
          step={5}
          value={scale}
          onChange={(e) => change(e.target.value)}
          aria-label={t("account.fontSize.slider")}
          className={own.slider}
          data-ui="FontSizeForm.sliderInput"
        />
        <label className={own.percent}>
          <input
            type="number"
            name="scale"
            min={MIN_FONT_SCALE}
            max={MAX_FONT_SCALE}
            step={1}
            required
            value={text}
            onChange={(e) => change(e.target.value)}
            aria-label={t("account.fontSize.percent")}
            className={`${styles.field} ${own.number}`}
            data-ui="FontSizeForm.percentInput"
          />
          %
        </label>
        <button
          type="button"
          className={styles.buttonSecondary}
          disabled={text === String(DEFAULT_FONT_SCALE)}
          onClick={() => change(String(DEFAULT_FONT_SCALE))}
          data-ui="FontSizeForm.resetButton"
        >
          {t("account.fontSize.reset")}
        </button>
      </div>
      <div className={own.sample} data-ui="FontSizeForm.sample">
        <p className={own.sampleHeading}>{t("account.fontSize.sampleHeading")}</p>
        <p>{t("account.fontSize.sampleText")}</p>
        <p className={own.sampleSmall}>{t("account.fontSize.sampleSmall")}</p>
      </div>
      <p className={styles.note}>{t("account.fontSize.note", { min: MIN_FONT_SCALE, max: MAX_FONT_SCALE })}</p>
      <StatusRow
        message={state.error ?? (state.saved !== undefined && state.saved === scale ? t("common.saved") : "")}
        className={state.error ? styles.error : styles.success}
        dataUi="FontSizeForm.status"
      >
        <button data-ui="FontSizeForm.submitButton" type="submit" disabled={pending} className={styles.button}>
          {pending ? t("common.saving") : t("common.save")}
        </button>
      </StatusRow>
    </form>
  );
}
