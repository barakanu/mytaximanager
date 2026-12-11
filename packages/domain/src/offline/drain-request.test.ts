import { describe, expect, it } from "vitest";
import { type DrainRequest, onDrainRequested, requestDrain } from "./drain-request";

/** A control asks for a drain; whoever owns the drain loop answers. */
describe("requestDrain", () => {
  it("hands the request to every listener, and to none once it has stopped", () => {
    const heard: DrainRequest[] = [];
    const stop = onDrainRequested((request) => heard.push(request));

    requestDrain();
    requestDrain({ force: true });
    expect(heard).toEqual([{}, { force: true }]);

    stop();
    requestDrain();
    expect(heard).toHaveLength(2);
  });
});
