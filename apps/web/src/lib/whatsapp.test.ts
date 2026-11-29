import { describe, expect, it } from "vitest";
import { whatsappChatHref, whatsappDigits, whatsappShareHref } from "./whatsapp";

describe("whatsappShareHref", () => {
  it("encodes the message for wa.me", () => {
    expect(whatsappShareHref("Hello\nworld")).toBe("https://wa.me/?text=Hello%0Aworld");
  });
});

describe("whatsappChatHref", () => {
  it("opens a chat with digits only", () => {
    expect(whatsappDigits("+1 555 555 0100")).toBe("15555550100");
    expect(whatsappChatHref("+1 555 555 0100")).toBe("https://wa.me/15555550100");
  });

  it("puts a ready message on the chat", () => {
    expect(whatsappChatHref("+15555550100", "Tu me dois 5 000")).toBe(
      "https://wa.me/15555550100?text=Tu%20me%20dois%205%20000",
    );
  });
});
