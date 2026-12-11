import { describe, expect, it } from "vitest";
import { describeDevice } from "./device-label";

/** What browsers actually send, trimmed to what the summary reads. */
const ANDROID_CHROME =
  "Mozilla/5.0 (Linux; Android 14; SM-A155F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Mobile Safari/537.36";
const IPHONE_SAFARI =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
const IPHONE_CHROME =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/128.0.0.0 Mobile/15E148 Safari/604.1";
const IPAD_FIREFOX =
  "Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/129.0 Mobile/15E148 Safari/605.1.15";
const LINUX_FIREFOX = "Mozilla/5.0 (X11; Linux x86_64; rv:130.0) Gecko/20100101 Firefox/130.0";
const WINDOWS_EDGE =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36 Edg/128.0.0.0";
const ANDROID_SAMSUNG =
  "Mozilla/5.0 (Linux; Android 13; SAMSUNG SM-A546B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/25.0 Chrome/121.0.0.0 Mobile Safari/537.36";
const MAC_SAFARI =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15";
const CHROMEBOOK =
  "Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36";

describe("describeDevice", () => {
  it("names the browser and the platform a manager's phone would be recognised by", () => {
    expect(describeDevice(ANDROID_CHROME)).toEqual({ browser: "Chrome", platform: "Android" });
    expect(describeDevice(IPHONE_SAFARI)).toEqual({ browser: "Safari", platform: "iPhone" });
    expect(describeDevice(LINUX_FIREFOX)).toEqual({ browser: "Firefox", platform: "Linux" });
  });

  it("tells the browsers apart that all claim to be Chrome, or Safari", () => {
    // Every Chromium browser says "Chrome"; every iOS browser says "Safari".
    expect(describeDevice(WINDOWS_EDGE)).toEqual({ browser: "Edge", platform: "Windows" });
    expect(describeDevice(ANDROID_SAMSUNG)).toEqual({
      browser: "Samsung Internet",
      platform: "Android",
    });
    expect(describeDevice(IPHONE_CHROME)).toEqual({ browser: "Chrome", platform: "iPhone" });
    expect(describeDevice(IPAD_FIREFOX)).toEqual({ browser: "Firefox", platform: "iPad" });
    // Chrome on a Mac has no "Version/", which is what marks Safari itself.
    expect(describeDevice(MAC_SAFARI)).toEqual({ browser: "Safari", platform: "macOS" });
    expect(describeDevice(CHROMEBOOK)).toEqual({ browser: "Chrome", platform: "ChromeOS" });
  });

  it("answers null on the side it cannot read, and on both for nothing at all", () => {
    expect(describeDevice("curl/8.9.1")).toEqual({ browser: null, platform: null });
    expect(describeDevice("Mozilla/5.0 (Linux; Android 14) SomethingNew/1.0")).toEqual({
      browser: null,
      platform: "Android",
    });
    expect(describeDevice(null)).toEqual({ browser: null, platform: null });
    expect(describeDevice("")).toEqual({ browser: null, platform: null });
  });
});
