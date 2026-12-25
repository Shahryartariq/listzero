import type { KeyboardEvent } from "react";

/**
 * Keys for a group where one option is chosen (role "radiogroup" or "tablist"): the arrows go to the
 * next or previous option and choose it, Home and End to the first and last. Put this on the group,
 * and `tabStop` on each option, so the whole group is one stop for Tab.
 */
export function onOptionKeys(e: KeyboardEvent<HTMLElement>) {
  if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
  const options = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="radio"], [role="tab"]')];
  const at = options.findIndex((o) => o === e.target);
  if (at < 0) return;
  const to: Record<string, number> = {
    ArrowRight: at + 1,
    ArrowDown: at + 1,
    ArrowLeft: at - 1,
    ArrowUp: at - 1,
    Home: 0,
    End: options.length - 1,
  };
  const target = to[e.key];
  if (target === undefined) return;
  e.preventDefault();
  const next = options[(target + options.length) % options.length];
  next?.focus();
  next?.click();
}

/** Only the chosen option is reached with Tab. */
export const tabStop = (chosen: boolean) => (chosen ? 0 : -1);
