import { describe, expect, it } from "vitest";
import { AppError } from "@mtm/domain/errors";
import { createConcurrencyLimiter } from "./concurrency";
import { SECRET_MAX_CONCURRENT, SECRET_MAX_WAITING, hashSecret, verifySecret } from "./secrets";

/** A task that finishes only when the test says so. */
function gate(): { task: () => Promise<string>; open: (value?: string) => void; started: boolean } {
  let open!: (value: string) => void;
  const finished = new Promise<string>((resolve) => {
    open = resolve;
  });
  const handle = {
    started: false,
    task: async () => {
      handle.started = true;
      return finished;
    },
    open: (value = "done") => open(value),
  };
  return handle;
}

/** The refusal a caller answers as "busy, try again": the domain's, not a class of this package. */
const BUSY = { messageKey: "auth.busy", status: 503 };

/** Lets every settled promise run its continuation. */
const flush = () => new Promise((resolve) => setImmediate(resolve));

describe("createConcurrencyLimiter", () => {
  it("runs no more than the ceiling at once", async () => {
    const limiter = createConcurrencyLimiter({ maxConcurrent: 2, maxWaiting: 5 });
    const gates = [gate(), gate(), gate()];
    const runs = gates.map((each) => limiter.run(each.task));

    await flush();
    expect(gates.map((each) => each.started)).toEqual([true, true, false]);
    expect(limiter.load()).toEqual({ active: 2, waiting: 1 });

    gates[0]!.open();
    await flush();
    expect(gates[2]!.started).toBe(true);
    expect(limiter.load()).toEqual({ active: 2, waiting: 0 });

    gates[1]!.open();
    gates[2]!.open("third");
    await expect(Promise.all(runs)).resolves.toEqual(["done", "done", "third"]);
    expect(limiter.load()).toEqual({ active: 0, waiting: 0 });
  });

  it("hands slots out in the order they were asked for", async () => {
    const limiter = createConcurrencyLimiter({ maxConcurrent: 1, maxWaiting: 5 });
    const order: number[] = [];
    const first = gate();
    const running = limiter.run(first.task);
    const queued = [1, 2, 3].map((n) =>
      limiter.run(async () => {
        order.push(n);
      }),
    );

    first.open();
    await Promise.all([running, ...queued]);
    expect(order).toEqual([1, 2, 3]);
  });

  it("refuses at once when the waiting line is full", async () => {
    const limiter = createConcurrencyLimiter({ maxConcurrent: 1, maxWaiting: 1 });
    const holder = gate();
    const waiter = gate();
    const running = limiter.run(holder.task);
    const waiting = limiter.run(waiter.task);

    await expect(limiter.run(async () => "never")).rejects.toMatchObject(BUSY);
    expect(limiter.load()).toEqual({ active: 1, waiting: 1 });

    holder.open();
    waiter.open();
    await Promise.all([running, waiting]);
  });

  it("lets work that may wait queue past the bound, still one slot at a time", async () => {
    const limiter = createConcurrencyLimiter({ maxConcurrent: 1, maxWaiting: 0 });
    const holder = gate();
    const running = limiter.run(holder.task);

    await expect(limiter.run(async () => "refused")).rejects.toMatchObject(BUSY);

    const patient = limiter.run(async () => "waited", { waitUnbounded: true });
    await flush();
    expect(limiter.load()).toEqual({ active: 1, waiting: 1 });

    holder.open();
    await expect(patient).resolves.toBe("waited");
    await running;
  });

  it("gives the slot back when a task fails", async () => {
    const limiter = createConcurrencyLimiter({ maxConcurrent: 1, maxWaiting: 0 });
    await expect(
      limiter.run(async () => {
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    expect(limiter.load()).toEqual({ active: 0, waiting: 0 });
    await expect(limiter.run(async () => "after")).resolves.toBe("after");
  });

  it("refuses a ceiling that could never run anything", () => {
    expect(() => createConcurrencyLimiter({ maxConcurrent: 0, maxWaiting: 1 })).toThrow(
      "maxConcurrent must be a whole number of at least 1 (received: 0)",
    );
    expect(() => createConcurrencyLimiter({ maxConcurrent: 1, maxWaiting: -1 })).toThrow(
      "maxWaiting must be a whole number of at least 0 (received: -1)",
    );
    expect(() => createConcurrencyLimiter({ maxConcurrent: 1.5, maxWaiting: 1 })).toThrow(
      "maxConcurrent must be a whole number of at least 1 (received: 1.5)",
    );
  });
});

describe("the process-wide scrypt limiter", () => {
  it("bounds a flood of verifications and answers the overflow with busy", async () => {
    const stored = await hashSecret("the real one");
    const flood = 24;

    // Started together, as a burst of sign-ins would be.
    const burst = (size: number) =>
      Promise.all(
        Array.from({ length: size }, () =>
          verifySecret("a guess", stored).then(
            (matched) => ({ matched }),
            (error: unknown) => ({ error }),
          ),
        ),
      );
    const outcomes = await burst(flood);
    const compared = outcomes.filter((outcome) => "matched" in outcome);
    const refused = outcomes.filter(
      (outcome) =>
        "error" in outcome &&
        outcome.error instanceof AppError &&
        outcome.error.messageKey === BUSY.messageKey,
    );

    expect(compared).toHaveLength(SECRET_MAX_CONCURRENT + SECRET_MAX_WAITING);
    expect(compared.every((outcome) => outcome.matched === false)).toBe(true);
    expect(refused).toHaveLength(flood - SECRET_MAX_CONCURRENT - SECRET_MAX_WAITING);

    // Every slot came back: a full line after the flood is served whole.
    const after = await burst(SECRET_MAX_CONCURRENT + SECRET_MAX_WAITING);
    expect(after.every((outcome) => "matched" in outcome)).toBe(true);
    // Real scrypt work, like the test below: its duration is the machine's
    // load, not what is being asserted.
  }, 30_000);

  it("never refuses a hash, however long the line", async () => {
    const hashes = await Promise.all(
      Array.from({ length: SECRET_MAX_CONCURRENT + SECRET_MAX_WAITING + 2 }, (_, index) =>
        hashSecret(`secret-${index}`),
      ),
    );
    expect(new Set(hashes).size).toBe(hashes.length);
  }, 30_000);
});
