import { describe, expect, it } from "vitest";
import { isReaderDisconnect, quietReaderDisconnects } from "./request-errors";

describe("quietReaderDisconnects", () => {
  function sink() {
    const written: unknown[][] = [];
    const target = {
      error(...parts: unknown[]) {
        written.push(parts);
      },
    };
    quietReaderDisconnects(target);
    return { target, written };
  }

  it("drops the line the server prints for a stream the reader abandoned", () => {
    const { target, written } = sink();
    // As Next's logger calls it: its prefix, then the error.
    target.error("⨯", new Error("The destination stream closed early."));
    expect(written).toEqual([]);
  });

  it("writes every other call as it was made", () => {
    const { target, written } = sink();
    const failure = new Error('relation "ledger_entries" does not exist');
    target.error("⨯", failure);
    target.error('{"level":"error","event":"request.failed"}');
    target.error("The destination stream closed early.");
    expect(written).toEqual([
      ["⨯", failure],
      ['{"level":"error","event":"request.failed"}'],
      ["The destination stream closed early."],
    ]);
  });
});

describe("isReaderDisconnect", () => {
  it("recognises a stream the reader abandoned, and an abort", () => {
    expect(isReaderDisconnect(new Error("The destination stream closed early."))).toBe(true);
    const abort = new Error("This operation was aborted");
    abort.name = "AbortError";
    expect(isReaderDisconnect(abort)).toBe(true);
  });

  it("reports everything else", () => {
    expect(isReaderDisconnect(new Error('relation "ledger_entries" does not exist'))).toBe(false);
    expect(
      isReaderDisconnect(new Error("The destination stream errored while writing data.")),
    ).toBe(false);
    expect(isReaderDisconnect("The destination stream closed early.")).toBe(false);
  });
});
