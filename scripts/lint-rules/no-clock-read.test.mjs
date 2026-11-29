import rule from "./no-clock-read.mjs";
import { ruleTester } from "./rule-tester.mjs";

const tester = ruleTester();
const edges = [{ edges: true }];

tester.run("no-clock-read, outside the domain", rule, {
  valid: [
    // The clock enters at a parameter's default…
    { code: "export function purge(now: Date = new Date()) { return now; }", options: edges },
    { code: "const wake = (at: number, now = Date.now()) => at - now;", options: edges },
    {
      code: "export function open(id: string, { now = new Date() }: { now?: Date } = {}) {}",
      options: edges,
    },
    { code: "class Runner { constructor(private now = new Date()) {} }", options: edges },
    // …or as a clock handed on as a value.
    { code: "let clock = (): number => Date.now();", options: edges },
    { code: "const now = options.now ?? (() => new Date());", options: edges },
    // A date built from a value is not a reading.
    { code: "const day = new Date(`${day}T00:00:00.000Z`);", options: edges },
    { code: "const later = new Date(now.getTime() + 1000);", options: edges },
    { code: "const clock = Date.now;", options: edges },
  ],
  invalid: [
    { code: "const erasedAt = new Date();", options: edges, errors: [{ messageId: "read" }] },
    {
      code: "if (session.expiresAt.getTime() <= Date.now()) return null;",
      options: edges,
      errors: [{ messageId: "read" }],
    },
    { code: "const stamp = Date();", options: edges, errors: [{ messageId: "read" }] },
    {
      code: "const expiresAt = new Date(Date.now() + LIFETIME);",
      options: edges,
      errors: [{ messageId: "read" }],
    },
    // A default that is not a parameter's is a reading in a body.
    {
      code: "function f(input: { at?: Date }) { const { at = new Date() } = input; return at; }",
      options: edges,
      errors: [{ messageId: "read" }],
    },
    // An arrow that does more than read is a body.
    {
      code: "const later = () => new Date().getTime() + 1;",
      options: edges,
      errors: [{ messageId: "read" }],
    },
  ],
});

tester.run("no-clock-read, in the domain", rule, {
  valid: [
    "export function today(timeZone: string, now: Date) { return businessDayOf(now, timeZone); }",
    "const day = new Date(`${day}T00:00:00.000Z`);",
  ],
  invalid: [
    {
      code: "export function today(timeZone: string, now: Date = new Date()) {}",
      errors: [{ messageId: "readInDomain" }],
    },
    { code: "const clock = () => Date.now();", errors: [{ messageId: "readInDomain" }] },
  ],
});
