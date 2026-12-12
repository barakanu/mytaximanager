/**
 * A User-Agent, summarised into what its owner would recognise.
 *
 * The settings screen lists an account's sessions and trusted devices so that
 * one nobody recognises can be closed. It listed them by their User-Agent
 * string, which a phone's width cut to "Mozilla/5.0 (Linux; Android 14; SM-A…"
 * — the same for every Android phone in the fleet. "Chrome · Android" is what
 * the row means; the whole string stays on the row as its tooltip.
 *
 * Product names, not translations: they are spelt the same in every language.
 * A string this does not recognise answers `null` on both sides, and the
 * catalogue words the fallback (`settings.unknownDevice`).
 */

export interface DeviceDescription {
  readonly browser: string | null;
  readonly platform: string | null;
}

/**
 * Browsers, most specific first: every Chromium browser also says "Chrome",
 * and on iOS every browser says "Safari", so the one that names itself wins.
 */
const BROWSERS: readonly { readonly name: string; readonly pattern: RegExp }[] = [
  { name: "Edge", pattern: /\bEdgA?\/|\bEdgiOS\//i },
  { name: "Opera", pattern: /\bOPR\/|\bOpera\b/ },
  { name: "Samsung Internet", pattern: /\bSamsungBrowser\// },
  { name: "Firefox", pattern: /\bFirefox\/|\bFxiOS\// },
  { name: "Chrome", pattern: /\bChrome\/|\bCriOS\// },
  // Chrome/CriOS already matched above; remaining Safari/ is Apple's browser.
  { name: "Safari", pattern: /\bSafari\// },
];

/** Platforms, with the tablet before the phone that its string also names. */
const PLATFORMS: readonly { readonly name: string; readonly pattern: RegExp }[] = [
  { name: "iPad", pattern: /\biPad\b/ },
  { name: "iPhone", pattern: /\biPhone\b|\biPod\b/ },
  { name: "Android", pattern: /\bAndroid\b/ },
  { name: "Windows", pattern: /\bWindows\b/ },
  { name: "macOS", pattern: /\bMacintosh\b|\bMac OS X\b/ },
  { name: "ChromeOS", pattern: /\bCrOS\b/ },
  { name: "Linux", pattern: /\bLinux\b|\bX11\b/ },
];

export function describeDevice(userAgent: string | null | undefined): DeviceDescription {
  if (!userAgent) return { browser: null, platform: null };
  return {
    browser: BROWSERS.find(({ pattern }) => pattern.test(userAgent))?.name ?? null,
    platform: PLATFORMS.find(({ pattern }) => pattern.test(userAgent))?.name ?? null,
  };
}
