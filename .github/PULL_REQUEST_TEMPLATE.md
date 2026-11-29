## What this changes

<!-- Describe the change and, more importantly, why it is needed. -->

## Why

<!-- The problem being solved. Link the issue: Closes #123 -->

## How it was verified

<!-- Tick what genuinely applies. Do not tick what you did not run. -->

- [ ] Unit tests cover the new behaviour
- [ ] Ran `pnpm check` locally and it passes
- [ ] Ran `pnpm check:full` (build and end-to-end), if a user can see the change
- [ ] Ran `scripts/backup-drill.sh`, if the images, compose or `docker/` changed
- [ ] Rehearsed the Traefik labels behind the edge before the deploy, if they changed
- [ ] Checked the change in the running app
- [ ] Tested offline entry and resynchronisation (if the field UI is touched)
- [ ] No user-facing string is hard-coded; all text goes through `messages/`

## Impact on data

- [ ] No schema change
- [ ] Schema change with a migration, reviewed for reversibility
- [ ] Touches the ledger, and the append-only rule is preserved

## Notes for the reviewer

<!-- Anything deliberately left out, known limitations, follow-up work. -->
