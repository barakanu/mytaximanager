/**
 * Keeping Tab inside a modal sheet.
 *
 * The sheet says `aria-modal`, which tells a screen reader the page behind is
 * out of reach — and a keyboard went on tabbing into that page anyway, under
 * the backdrop, onto links nobody could see. Tab from the last control goes back
 * to the first, Shift+Tab from the first (or from the sheet itself) to the last.
 */

/** What a keyboard can land on, in the order it lands on them. */
const FOCUSABLE = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled]):not([type='hidden'])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "summary",
  "[tabindex]:not([tabindex='-1'])",
].join(",");

/**
 * Where focus has to go instead of where the browser would send it, or `null`
 * to let the browser move it.
 *
 * Pure, so the wrap-around is tested without a DOM: `items` are the sheet's
 * focusable elements in order, `active` is what holds focus now, and `container`
 * is the sheet, which holds focus itself right after it opens.
 */
export function wrapFocus<T>(
  items: readonly T[],
  active: T | null,
  backwards: boolean,
  container: T,
): T | null {
  const first = items[0];
  const last = items[items.length - 1];
  if (first === undefined || last === undefined) return container;

  const index = active === null ? -1 : items.indexOf(active);
  if (index === -1) {
    // Focus is on the sheet itself, or has somehow left it: bring it back in.
    return backwards ? last : first;
  }
  if (backwards && index === 0) return last;
  if (!backwards && index === items.length - 1) return first;
  return null;
}

/** Wires `wrapFocus` to a real keydown inside `container`. */
export function trapTab(event: KeyboardEvent, container: HTMLElement): void {
  if (event.key !== "Tab") return;
  const items = [...container.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    (element) => element.offsetParent !== null || element === document.activeElement,
  );
  const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const target = wrapFocus(items, active, event.shiftKey, container);
  if (target === null) return;
  event.preventDefault();
  target.focus();
}
