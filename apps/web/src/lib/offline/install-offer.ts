/**
 * The browser's one-shot install offer (`beforeinstallprompt`).
 *
 * Captured once for the whole tab so the layout banner and the sync panel can
 * both offer "Install" without racing for the same event. Chromium fires it;
 * Safari and Firefox never do — callers then show copy without a button.
 */

export interface InstallOffer {
  prompt: () => Promise<void>;
  readonly userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

let offer: InstallOffer | null = null;
let windowBindings = 0;
let boundTarget: Pick<Window, "addEventListener" | "removeEventListener"> | null = null;
let onPrompt: ((event: Event) => void) | null = null;
let onInstalled: (() => void) | null = null;
const listeners = new Set<() => void>();

function publish(): void {
  for (const listener of listeners) listener();
}

/** The deferred install event, or null when none is held. */
export function installOffer(): InstallOffer | null {
  return offer;
}

/** Hears the offer arrive or be spent. Returns the way to stop listening. */
export function onInstallOfferChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Start capturing `beforeinstallprompt` for this tab. Safe to call from several
 * components: the window listeners are ref-counted and stay up while any
 * caller is mounted.
 */
export function listenForInstallOffer(
  target:
    Pick<Window, "addEventListener" | "removeEventListener"> | null | undefined = typeof window ===
  "undefined"
    ? undefined
    : window,
): () => void {
  if (!target) return () => undefined;

  if (windowBindings === 0) {
    boundTarget = target;
    onPrompt = (event: Event) => {
      event.preventDefault();
      const candidate = event as Event & Partial<InstallOffer>;
      if (typeof candidate.prompt !== "function" || !candidate.userChoice) return;
      offer = { prompt: () => candidate.prompt!(), userChoice: candidate.userChoice };
      publish();
    };
    onInstalled = () => {
      offer = null;
      publish();
    };
    target.addEventListener("beforeinstallprompt", onPrompt);
    target.addEventListener("appinstalled", onInstalled);
  }
  windowBindings += 1;

  return () => {
    windowBindings = Math.max(0, windowBindings - 1);
    if (windowBindings > 0 || !boundTarget || !onPrompt || !onInstalled) return;
    boundTarget.removeEventListener("beforeinstallprompt", onPrompt);
    boundTarget.removeEventListener("appinstalled", onInstalled);
    boundTarget = null;
    onPrompt = null;
    onInstalled = null;
  };
}

/**
 * Run the deferred prompt and drop the offer (Chromium allows one call per
 * event). Returns whether the person accepted, or null when there was no offer.
 */
export async function acceptInstallOffer(): Promise<"accepted" | "dismissed" | null> {
  const current = offer;
  if (!current) return null;
  offer = null;
  publish();
  await current.prompt();
  const { outcome } = await current.userChoice;
  return outcome;
}

/** Test-only: put an offer in place without a browser event. */
export function setInstallOfferForTests(next: InstallOffer | null): void {
  offer = next;
  publish();
}

/** Test-only: clear offer and window bindings. */
export function resetInstallOfferForTests(): void {
  offer = null;
  windowBindings = 0;
  boundTarget = null;
  onPrompt = null;
  onInstalled = null;
}
