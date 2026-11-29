import { describe, expect, it } from "vitest";
import { isKnownPushEndpoint } from "./push-endpoint";

describe("isKnownPushEndpoint", () => {
  it("accepts what each supported browser's push service hands out", () => {
    for (const endpoint of [
      "https://fcm.googleapis.com/fcm/send/abc:def",
      "https://updates.push.services.mozilla.com/wpush/v2/gAAAA",
      "https://web.push.apple.com/QGuQyavXutnMH",
      "https://wns2-par02p.notify.windows.com/w/?token=BQYAAA",
    ]) {
      expect(isKnownPushEndpoint(endpoint)).toBe(true);
    }
  });

  it("refuses anything else the server would be made to call", () => {
    const withCredentials = new URL("https://fcm.googleapis.com/fcm/send/abc");
    withCredentials.username = "user";
    withCredentials.password = "pass";

    for (const endpoint of [
      "http://fcm.googleapis.com/fcm/send/abc",
      "https://fcm.googleapis.com:8443/fcm/send/abc",
      withCredentials.toString(),
      "https://fcm.googleapis.com.example.com/fcm/send/abc",
      "https://notify.windows.com.example.com/w",
      "https://localhost/push",
      "https://169.254.169.254/latest/meta-data",
      "https://push.example.com/shared",
      "not a url",
    ]) {
      expect(isKnownPushEndpoint(endpoint)).toBe(false);
    }
  });
});
