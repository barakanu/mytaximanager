import type { Page } from "@playwright/test";

/**
 * What a thumb can hit: every control at least 44px tall, measured in the
 * browser rather than read from class names — a control is as big as it
 * renders, whatever its classes meant to say.
 *
 * One measure for every spec that asks. Five copies had drifted into three
 * selectors: one measured `main` only, one forgot that a checkbox is hit
 * through its label, and two clicked summaries that a popover left open had
 * covered.
 */

const MINIMUM = 44;

/**
 * The phone the targets are measured on: a common handset's width, touch, and
 * the page's own viewport honoured. `test.use(PHONE)` in a spec or a block.
 * (The journeys and the field-first finish are walked on the narrowest one,
 * 360px, as a width of their own.)
 */
export const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };

/** Every visible control shorter than the minimum, described — on the page, or inside `scope`. */
export async function tooSmall(page: Page, scope = "body"): Promise<string[]> {
  return page.evaluate(
    ({ minimum, scope }) => {
      const controls = document.querySelectorAll<HTMLElement>(
        ["a[href]", "button", "summary", "select", "input:not([type='hidden'])", "textarea"]
          .map((control) => `${scope} ${control}`)
          .join(", "),
      );
      const offenders: string[] = [];
      for (const control of controls) {
        const box = control.getBoundingClientRect();
        if (box.width === 0 || box.height === 0) continue;
        const style = getComputedStyle(control);
        if (style.visibility === "hidden") continue;
        // A visually hidden control — the skip link, an sr-only input — is
        // reached otherwise; a checkbox is measured by the label that wraps it.
        if (box.width <= 1 && box.height <= 1) continue;
        const target =
          control instanceof HTMLInputElement && control.type === "checkbox"
            ? (control.closest("label") ?? control)
            : control;
        const height = target.getBoundingClientRect().height;
        if (height + 0.5 < minimum) {
          offenders.push(
            `${target.tagName.toLowerCase()} "${(target.textContent ?? "").trim().slice(0, 40)}" ${Math.round(height)}px`,
          );
        }
      }
      return offenders;
    },
    { minimum: MINIMUM, scope },
  );
}

/** Two frames: what a lazy disclosure holds is rendered a moment after it opens. */
function settled(page: Page): Promise<void> {
  return page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
}

/**
 * Opens every disclosure on the screen, and those inside them: a lazy one only
 * renders what it holds — other disclosures included — once it is open.
 *
 * The page is hydrated first: a lazy panel renders what it holds only once
 * the client has arrived, and one opened before that stays empty.
 *
 * Opened by setting `open` rather than by a click: a popover left open drops
 * its panel over whatever sits under its control — the period menu under the
 * header's export — and a click on the covered summary is intercepted
 * forever. What is measured is the size of every control once everything is
 * out, not how it was opened; a lazy panel still renders, because setting
 * `open` fires the same `toggle` event a click does. Popovers are left to
 * `openPopovers`, which measures them one at a time.
 */
export async function openEverything(page: Page): Promise<void> {
  await page.waitForLoadState("networkidle");
  const closed = page.locator("main details:not([open]):not([data-popover]) > summary:visible");
  for (let opened = 0; opened < 60; opened += 1) {
    await settled(page);
    if ((await closed.count()) === 0) return;
    await closed.first().evaluate((summary) => {
      (summary.parentElement as HTMLDetailsElement).open = true;
    });
  }
}

/**
 * Every floating panel on the screen, opened one at a time and measured: the
 * links inside the period menu are targets too, and the only ones a closed
 * `details` hides from `tooSmall`.
 */
export async function openPopovers(page: Page): Promise<string[]> {
  const offenders: string[] = [];
  const popovers = page.locator("main details[data-popover]");
  for (let index = 0; index < (await popovers.count()); index += 1) {
    const popover = popovers.nth(index);
    await popover.locator("summary").click();
    offenders.push(...(await tooSmall(page, "main details[data-popover][open]")));
    await page.keyboard.press("Escape");
  }
  return offenders;
}
