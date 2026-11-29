import { afterEach, describe, expect, it, vi } from "vitest";
import { captureException } from "./index";
import { initObservability } from "./node";
import { disarmForTests } from "./state";

afterEach(() => {
  disarmForTests();
  vi.restoreAllMocks();
});

function quietErrors() {
  return vi.spyOn(console, "error").mockImplementation(() => undefined);
}

describe("initObservability", () => {
  it("names the process in its lines, and keeps the first name", async () => {
    await initObservability({ service: "mtm-worker" });
    const error = quietErrors();
    captureException(new Error("x"));
    expect(JSON.parse(String(error.mock.calls[0]?.[0]))).toMatchObject({ service: "mtm-worker" });

    await initObservability({ service: "mtm-other" });
    captureException(new Error("y"));
    expect(JSON.parse(String(error.mock.calls[1]?.[0]))).toMatchObject({ service: "mtm-worker" });
  });
});
