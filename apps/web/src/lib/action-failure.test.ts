import { describe, expect, it } from "vitest";
import { classifyActionFailure } from "./action-failure";

/**
 * A form bound to a server action decides from this whether to keep what was
 * typed and say the network is down, or to let the router navigate.
 */

describe("classifyActionFailure", () => {
  it("leaves the router's own redirects and not-found answers to the router", () => {
    const redirect = Object.assign(new Error("NEXT_REDIRECT"), {
      digest: "NEXT_REDIRECT;replace;/dashboard;307;",
    });
    const missing = Object.assign(new Error("NEXT_HTTP_ERROR_FALLBACK;404"), {
      digest: "NEXT_HTTP_ERROR_FALLBACK;404",
    });
    expect(classifyActionFailure(redirect, true)).toBe("navigation");
    expect(classifyActionFailure(redirect, false)).toBe("navigation");
    expect(classifyActionFailure(missing, true)).toBe("navigation");
  });

  it("answers the redirect to the sign-in screen in the form, as a lapsed session", () => {
    const signIn = Object.assign(new Error("NEXT_REDIRECT"), {
      digest: "NEXT_REDIRECT;replace;/sign-in;307;",
    });
    const signInWithNotice = Object.assign(new Error("NEXT_REDIRECT"), {
      digest: "NEXT_REDIRECT;push;/sign-in?notice=signedOut;307;",
    });
    expect(classifyActionFailure(signIn, true)).toBe("signedOut");
    expect(classifyActionFailure(signIn, false)).toBe("signedOut");
    expect(classifyActionFailure(signInWithNotice, true)).toBe("signedOut");
  });

  it("does not mistake another screen under /sign-in for the sign-in screen", () => {
    const other = Object.assign(new Error("NEXT_REDIRECT"), {
      digest: "NEXT_REDIRECT;replace;/sign-in-help;307;",
    });
    expect(classifyActionFailure(other, true)).toBe("navigation");
  });

  it("calls a request that never arrived a network failure, in every browser's wording", () => {
    for (const message of ["Failed to fetch", "Load failed", "NetworkError when attempting"]) {
      expect(classifyActionFailure(new TypeError(message), true)).toBe("network");
    }
  });

  it("calls anything a browser that knows it is offline a network failure", () => {
    expect(classifyActionFailure(new Error("whatever"), false)).toBe("network");
  });

  it("calls a portal's page in place of the action's answer a network failure", () => {
    const portal = Object.assign(new Error("An unexpected response was received"), {
      __NEXT_ERROR_CODE: "E394",
    });
    expect(classifyActionFailure(portal, true)).toBe("network");
  });

  it("keeps anything else unexpected", () => {
    expect(classifyActionFailure(new Error("boom"), true)).toBe("unexpected");
    expect(classifyActionFailure("a string", true)).toBe("unexpected");
    expect(classifyActionFailure(null, true)).toBe("unexpected");
  });
});
