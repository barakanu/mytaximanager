# Add a test

Prove the behaviour you were given at the lowest layer that can hold it. The
map of layers is [`docs/testing.md`](../testing.md).

Work in this order.

1. **Name the claim.** One sentence: what must be true, and what would prove
   it false. If the claim is a database refusal (constraint, trigger, grant),
   the migration workflow already requires its guarantee test
   ([`migration.md`](migration.md)) — write that test with the migration, not
   after.

2. **Pick the layer.**

   | The claim needs…                   | Layer       | Put the file…                                                                 |
   | ---------------------------------- | ----------- | ----------------------------------------------------------------------------- |
   | No I/O, or a fake                  | Unit        | Beside the source as `*.test.ts` (web component/hook mounts: `*.dom.test.ts`) |
   | Services against Postgres          | Integration | `packages/services/tests/<same folder as the source>/…`                       |
   | What the database itself refuses   | Guarantee   | `packages/services/tests/guarantees/…`                                        |
   | A browser journey across the stack | End-to-end  | `apps/web/e2e/<journey>.spec.ts`                                              |

   Do not add an end-to-end case for a domain rule or a service refusal that a
   unit or integration test can already fail.

3. **Run the suite that will hold it.**

   ```bash
   pnpm test                          # every workspace's Vitest suite
   pnpm --filter @mtm/services test:unit
   pnpm --filter @mtm/services test:integration   # needs pnpm db:test:setup
   pnpm e2e                           # needs build / PLAYWRIGHT_SKIP_BUILD and storage:setup
   ```

   A finished change still passes `pnpm check`. A change that touches the UI
   or the schema also passes `pnpm check:full`.

4. **Make it fail for one reason.**
   - Name the failure a refusal expects — the constraint (`refusedBy`), the
     `messageKey`, the message — never a bare `toThrow()`.
   - A test never skips itself. A service it needs and does not find (the
     database, the object store) fails it, with the command that starts it.
   - No sleep, and no assertion on how long something took. Wait for a
     condition: `vi.waitFor`, Playwright's own auto-waiting.
   - Isolation belongs to the harness: each worker has its own database, each
     test or spec file starts from a reset one, and the end-to-end servers keep
     no cache across resets. A test that needs an earlier test's rows is a bug.

5. **Keep the pyramid thin at the top.** An end-to-end file covers a path a
   person takes (sign-in, a day's takings, offline drain, papers). It does not
   restate every branch the unit and integration suites already pin.
