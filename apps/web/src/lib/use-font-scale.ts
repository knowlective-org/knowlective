import { useSyncExternalStore } from "react";

const read = () => document.documentElement.style.getPropertyValue("--font-scale");

function watch(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["style"] });
  return () => observer.disconnect();
}

// The text size on <html> (lib/font-scale.ts), as it changes while a screen
// is open (saved in another tab). For a height worked out from text: list it
// in the effect's dependencies.
export function useFontScale(): string {
  return useSyncExternalStore(watch, read, () => "");
}
