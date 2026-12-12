# Changelog

All notable changes to this project are recorded here.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and
this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

One sentence per change, saying what is different for whoever uses or runs this.
Why, and how it was verified, is in the pull request the change came with.

The public history starts at 0.14.1. 0.14.0, the first release under the MIT
License, was published on 2026-12-11 and withdrawn the same day: 0.14.1
replaces it. The version headings before 0.14.1 remain as a product history;
they have no tag and no compare link here. They describe development before
publication, and may name files, scripts or settings that are not in the
public tree.

## [Unreleased]

### Added

- The signed-in app asks the browser for persistent storage for the on-device queue, and the sync panel (and "on this device") warn when storage stays best-effort or when an entry has waited a full day without leaving.
- When waiting entries sit on best-effort storage and Chromium still holds an install offer, the sync panel offers Install even after the layout banner was dismissed — an installed app keeps that storage more reliably.

### Fixed

- SonarCloud reliability and security findings: string sorts use an explicit compare function, `reduce` calls carry an initial value, host tools are resolved to absolute paths before `spawn`/`execFile`, Docker package installs use `--ignore-scripts` with an explicit rebuild of allowed native packages, and historical Prisma migrations are excluded from Automatic Analysis so PostgreSQL SQL is not scored as PL/SQL.
- SonarCloud S5332 on `nodemailer.createTransport` (clear-text HTTP false positive): the SMTP factory lives in `smtp-transport.ts` (ignored for that rule), the test mailbox is a pure in-memory `sendMail` stub, and production options still force TLS via `secure` / `requireTLS`.

## [0.14.1] - 2026-12-11

### Added

- `MTM_LEGAL_TEXTS_REVIEWED`: the terms of service and the privacy notice are templates shipped with the software, and `/terms` and `/privacy` now open on a notice saying so until the host's `.env` sets it to `1`. Set it once you have had both texts reviewed and adapted for your service; any other value stops the app and the worker at start, and the production check warns while it is unset (`docs/operations.md`, "Legal texts are templates").
- The privacy notice names what leaves the platform — the hash prefix sent to the Pwned Passwords service when a password is chosen, the browser's push service that delivers a notification, the WhatsApp links a person chooses to open — and says that erased data can remain in the encrypted backups until they are deleted, quoting the stack's own `BACKUP_RETENTION_DAYS`. The app and the worker now receive that variable, and refuse to start on a value the backup service would refuse.
- `THIRD_PARTY_NOTICES.md` says which image holds which GPL or LGPL package, that each is an unmodified distribution package, and where the source it was built from is recorded; it and the README carry a trademark and non-affiliation note, and the notices say the product mark is the project's own drawing.

### Changed

- `pnpm db:demo` replays a new history: `packages/services/scripts/demo/history.json` is now the output of a seeded generator beside it (`pnpm --filter @mtm/services run demo:history` rewrites it), a test holds the file to the generator, and the demo's figures are no longer the ones earlier versions showed.
- A paid invoice prints the French mentions — the VAT clause of the regime, no discount for early payment, late-payment penalties, the fixed recovery fee — only for a seller whose registration number is a SIRET or whose VAT number is French. For any other seller it prints one neutral line saying whether the totals hold VAT, cites no law, and labels the registration number as such. Check **Details** in the console: a seller with neither number now gets the neutral line.
- `/.well-known/security.txt` points `Policy` at this repository's `SECURITY.md` instead of a page the deployment never served, and computes `Expires`, just under a year ahead, instead of carrying a fixed date.
- The public pages and the FAQ promise only what the software does: the books keep their history, the software makes an encrypted backup every night that the operator runs and keeps, personal data is erased from the application while accounting entries stay, and receipts are ready to send on WhatsApp rather than sent.
- The project is reached through GitHub alone: a conduct concern or anything private goes through the repository's private report form, and `CODE_OF_CONDUCT.md` and `SUPPORT.md` publish no mailbox.
- The papers under `docs/security/` say at their top that they are the maintainer's self-assessment, not an audit or a certification, and that they do not determine which law applies to a deployment; `human-actions.md` is an operator's checklist template with every box unticked; the compliance posture says what is stored about a driver's papers and leaves its legal qualification to the operator's counsel.
- Every workspace manifest declares the MIT licence.
- The comment at the top of the migration `20261004120000_a_driver_licence_is_a_dated_paper` is reworded; its SQL is unchanged. A database that applied it before this version makes `prisma migrate deploy` warn that the migration was modified since it was applied: the warning is expected and the deploy goes on. It stops once the recorded checksum is the new one: `UPDATE _prisma_migrations SET checksum = '7426d2889912b14e8fcccbea38498891209a18bf7ad76c4b47746dc75ee31b94' WHERE migration_name = '20261004120000_a_driver_licence_is_a_dated_paper';`.
- Production dependencies move forward: Next.js 16.5.0, next-intl 4.16.3, Lucide 1.87.0, the AWS SDK, nodemailer 10.6.3, SimpleWebAuthn 14.1.0, and the shared Vitest and Node type pins.
- The web tests' browser stand-in is jsdom 31.
- Web push is sent with `web-push` 4. The calls are unchanged; the library is now an ECMAScript module, so the application imports its named exports, and the vulnerable transitive dependencies of 3.6.7 are gone.

### Fixed

- A production check now refuses VAPID keys whose subject a push service will not accept (missing, `http:`, `localhost`, or a documentation address). Until now that looked configured and the evening reminder never left the server.

## [0.14.0] - 2026-12-11

### Added

- Every screen's footer links to the source code of the version it serves; `MTM_SOURCE_URL` at build time points a modified deployment at its own source.
- Every image carries the project's licence and its third-party notices under `/usr/share/licenses/mytaximanager/`; the web, worker and migrate images also carry the licence texts of their production dependencies, collected when the image is built (`pnpm third-party:licenses` writes the same file from an install).
- `SUPPORT.md` and `THIRD_PARTY_NOTICES.md` say where to ask for help and what the project is built from; `CONTRIBUTING.md` says how a change is proposed and reviewed.

### Changed

- Four documents under `docs/security/` have English names: `human-actions.md`, `asvs-matrix.md`, `residual-risks.md` and `saas-owasp-evaluation.md`.
- The source is free software under MIT; the build information reports that license instead of `UNLICENSED`.
- The web, worker and migrate images run Node 26.14.0, and the backup image is built on Alpine 3.25.0.
- `pnpm db:demo` replays a reworked nine-month history.
- A deployment refuses to start until `MTM_SECURITY_CONTACT` is a real `mailto:` or `https:` address, so `/.well-known/security.txt` cannot advertise a placeholder mailbox.
- The nightly backup can read the photograph bucket with `STORAGE_BACKUP_ACCESS_KEY` and `STORAGE_BACKUP_SECRET_KEY` when the store can mint a list-and-get principal; restore still uses the root key. RustFS 1.0 cannot mint one, so an unset pair keeps the shared root key.
- TOTP seeds, passkeys, WebAuthn challenges and the MFA-pending cookie are visible only to the account they belong to. A connection that names nobody sees none of them.
- The dashboard's "last entry received" lookup is indexed on `(fleetId, createdAt)`.
- A sign-in the process turns away logs `auth.busy`, so an alert can watch the same name the phone is shown.
- On a narrow screen the public header has a menu for pricing and help.
- Starting an authenticator-app enrollment can be cancelled before a code is entered.
- Profile and Alerts each say which language setting is which.

### Fixed

- `pnpm db:migrate` generates the Prisma client, so the README's first run works from a fresh clone; `pnpm db:seed` used to stop there on a missing module.

### Security

- lodash is pinned to 4.18.1 in the workspace and the migration image, past GHSA-r5fr-rjxr-66jc and GHSA-xxjr-mmjv-4gpg; it arrives only through Prisma Studio's charts, which nothing here opens.
- The check that refuses a guessable password trims the digits at either end of what was typed in linear time, whatever the length, instead of with a pattern a backtracking engine runs in quadratic time.
- cross-spawn is pinned to 7.1.2 in the workspace and the migration image, past CVE-2026-137197, CVE-2026-137198 and CVE-2026-137199; it arrives only through the Prisma CLI.
- The four images raise busybox and OpenSSL to the releases that fix CVE-2026-140044, CVE-2026-107494 and CVE-2026-124709, ahead of the base images they are built from.

## [0.13.0] - 2026-10-17

### Added

- A motorcycle can name the partner who brought it — bought with their own money, or owned before the books — and its price then counts as that partner's contribution on the capital screen, so a fleet that opens its books with motorcycles reads its owners' share of them instead of nothing.

- A day's takings record sends the driver a receipt on WhatsApp, to their own number; a driver's page has a statement for this week, last week or this month — each day, its reason when short, the total against what was expected and what is still owed — copied or sent the same way.

- A motorcycle’s card on the day names a rider whose required paper is missing or already expired, the same way it names a motorcycle riding without insurance. Both stay on the row after the takings are recorded. A paper only inside the warning window stays in the papers line above the cards.
- The console's **Details** page holds how fleets pay the platform, whom they write to and who sells (terms, privacy notice, invoices); **Today** lists what is still missing before a first sale. The `BILLING_*`, `SUPPORT_*` and `OPERATOR_*` host variables are gone: type the values in the console once after deploying.
- The day, the week and the month’s statement open WhatsApp with the report already written, beside the copy button — the same gesture as sharing how to pay. The day’s message now includes expenses, cash and open debts, not only the takings.
- Late debts on the day list on Today with the collect/repay form on that screen for managers (partners still open the debt); not only a total and a link to Debts.
- An uncounted cash or maintenance account on the day opens the count form there, so the evening ends without leaving for the cash book.
- A driver’s page opens WhatsApp with what they still owe already written (when a phone is on file), beside the call link.
- GDPR / hygiene packaging under `docs/security/`: compliance posture map, Art. 30 record of processing, DPA outline for counsel, and an internal security policy — linked from `SECURITY.md` and operations.
- A dated SaaS / OWASP security evaluation lives under `docs/security/`; service tests prove a manager cannot read or void another fleet’s revenue, expense or debt by UUID alone.
- Subscription renewal starts from the last confirmed payment’s length and method; the banner’s “Renew” link jumps to the declaration form, and Help answers whether the subscription renews by itself.
- Getting started offers an optional step to turn on evening push reminders (Settings → Notifications), so the trial’s daily habit is one checklist tap away.
- Subscription’s “how to pay” block shares the fleet reference and payment channels on WhatsApp, so a manager can send them to whoever pays.
- A trusted device’s PIN unlock asks for a second factor again after fourteen days without MFA on that browser; Settings forgets any listed trusted device (not only this one); setting a PIN or removing a factor uses the same step-up as other irreversible acts.
- Refusals that are not only the manager role gate — attachments, another partner’s contribution, another account’s trail, self-deactivation, the console — write `AUTHORIZATION_DENIED` with a named gate, so the security pressure view sees them.
- Declaring a payment keeps writing open until confirmation (or withdrawal), unless an operator has suspended the fleet — so a weekend payment no longer closes Saturday's books while the console is quiet.
- Getting started after signup lands on the setup checklist (not an empty day), returns there after each setup save, and treats seeded operating terms as already done; a new fleet works every weekday so the first evening always owes a taking. The checklist offers optional steps to record debts and advances still running and a capital contribution for cash already in the drawer, and the operating step names the activity’s first day for fleets that already have a history.
- Withdrawing another account’s access asks for the password (or a recent step-up) again, like a password reset or an erasure.
- When writing is closed, partners are told to ask a manager rather than sent alone to billing; subscription nudges link to billing for managers only; write actions stay hidden while writing is closed; an invitation’s “sign in” returns to the invite link; a manager can withdraw a payment still waiting for confirmation.
- The day shows open debts and advances with the same totals as Debts (and how many are late); the overview’s attention and debts block count shortfalls too; a withdrawn payment declaration is labelled as withdrawn, not as “not found”; the month’s statement and the closing of the books lead to each other; a cash count’s page returns to that day; the demo books include a matched drawer count and a period closing.
- Every account owes a second factor (passkey or TOTP); the console switch is gone, and the last factor cannot be removed.
- A confirmed payment prints as a French commercial invoice (seller, buyer, line, VAT regime, late-payment clauses), numbered in one platform series per year (`FAC-YYYY-NNNN`).
- Declaring a payment waits for the fleet’s billing address (printed as the buyer on the invoice); getting started offers optional steps to set the first day of the books and the billing address, and saving the address from billing returns there.
- A cash count typed without signal waits on the phone and is recorded once when the network returns, like a transfer or the day’s takings.
- An invitation defaults to manager (who can record evenings); the role hint, getting-started team step and help name what each seat can do.
- A fleet may set a billing address (Settings → Fleet) printed on invoices; voiding a confirmed invoice issues a credit note (`AVO-YYYY-NNNN`) on the same document and in the operator CSV.
- Production env assessment warns when payment channels, operator legal identity, SIRET or notify mail are missing.
- Opening a fleet (signup or a second business) seats the founder as a managing partner, so they can record opening capital without inviting themselves.
- The commercial end-to-end suite covers rejecting a declared payment, voiding a confirmed invoice (credit note), and recording opening cash from the setup checklist.

### Changed

- An empty logbook and an empty task list show their empty state and their button alone: the search, the kinds and the motorcycle menu appear once there is something to sort.

- When a platform publishes neither payment details nor an address, the subscription page sends the manager to the help page's note instead of promising the details "soon".
- `apps/web/next-env.d.ts` is no longer tracked: `next typegen`, which the gate's first wave now runs once beside the Prisma client, writes it before the lint and the typecheck read it.

- A motorcycle whose insurance was never recorded is answered in the papers alert by "Noter l'assurance", leading to its papers; taking it off the road is offered only when a recorded insurance has run out.

- On a laptop the rail folds the places you are not in to their names, each leading to its first screen, so the reports are no longer hidden under an inner scroll at 1366 × 768; a taller window still shows every screen.
- The day's strip always holds the day on screen, even a day the drivers keep, and such a day says that no takings are due instead of drawing an empty bar.
- Signing up asks for the address, which signs in, and offers the username as an option; the fields stand in two groups, the fleet and the account.
- The console's first screen leads with what came in this month and when a fleet last wrote, lists where the fleets stand as one tally, and shows how far they got as three steps — opened, set going, paid — instead of ten tiles that repeated each other.

- The front door and the prices say what a fleet now gets for its drivers — a receipt for each day's takings and the week's statement on their WhatsApp — and that motorcycles bought months ago come in with their real dates.

- Settings read as three lists under headings — the fleet, your account, help and data — instead of fourteen rows alternating between the fleet's settings and the reader's own; a partner sees the last two.

- A fleet types its motorcycles and drivers with their real dates, however long before the books they were bought, put on the road or joined; only days of money and work stay after the books' first day. A motorcycle on the road before the books may say what it had already paid back, and its payback and weekly pace count from the books' first day instead of reading as a launch wholly unpaid.

- Getting started reads as the essentials an evening needs (terms, a motorcycle, a driver: “3 of 3”) and, apart, what can wait — papers, history and balances already running, the team, reminders, the unlock code, the billing address; once the essentials are done it says the fleet is ready and leads to the day first. A new step asks for the insurance and licences the day screen flags as unknown.

- The console’s Security page lists every account that still owes a second factor (not only a count), each opening the support page.
- An invitation’s lead, WhatsApp text and invite page say a passkey or authenticator app comes after the password.
- A voided paid invoice prints as a credit note (title, AVO number first, original FAC referenced), on the fleet page and in the console.
- Confirming or recording a payment from the console needs the fleet’s billing address first — the same gate as a manager’s declaration — so every invoice has a buyer.
- Security help no longer says the password alone is enough: every account needs a passkey or an authenticator app.
- Names that meant “second factor” no longer say “passkey”: account badges, settings gap copy, and the MFA platform module; passkey-only prompts keep passkey names.
- Settings → Accounts marks every account without a second factor, and the list lead names the three ways to open access; opening a seat without an invite is two clear sections. The console’s Security page shows MFA coverage without a switch.

- Suspending a fleet’s writing in the console asks for a second tap, like withdrawing an account.
- A fleet’s members in the console link through to that account’s support page.
- On a day with no driver assigned, collecting the full day stays the primary tap; assigning a rider sits beside it.
- Write actions on expenses, debts, drivers, cashbook, capital, closing and the day hide when the subscription has lapsed, instead of failing only on submit.
- Help and terms name an authenticator app beside a passkey as a second factor.
- An account may enroll a **TOTP authenticator** (Authy / Google Authenticator) beside or instead of a passkey; the platform rule becomes “require a second factor”, and `/mfa` offers a choice when both are enrolled.
- The console's **Accounts** finds any account whichever fleet holds it and brings its holder back: a password link by mail, a temporary password shown once, the sign-in block lifted, every session closed (its passkeys too, for a lost telephone), each with a reason on the trail.
- The console's **Security** lists who still owes a second factor, the accounts a sign-in block holds right now, and the trail of acts on access across every fleet, with everything an operator did.
- The console's **Platform** shows the release, the database and its migrations, the scheduled jobs, the last backup and its size, sends the operator a test mail, and names or removes the other operators (never the last one).
- The backup service writes its last successful run, with the dump's size, into the `mtm_backup_status` volume, which the application mounts read-only.

### Fixed

- The line asking to confirm an address is shown only where mail goes out: without it, it stood above every page for good, offering a link that could never arrive.

- The overview no longer compares a period with days before the books opened: a new fleet's first weeks showed every figure as a rise from nothing.

- A past day no longer runs past a phone's edge: its navigator, the way back to today and the copy row wrap instead of widening the page.
- The day's card names "Chauffeur sans papier valide", as the rest of the application says chauffeur.
- The line naming the next setup step no longer repeats itself on the checklist and on the page it leads to.

- One fleet's request no longer reads with another fleet's rows: every database checkout sets or resets the fleet, the request's fleet reaches server actions and the components beside a page, and Prisma no longer sends one request's read by id as another's.
- A fleet opened by signup finds its own partners on the capital screens, and records stand-downs and target changes; a visitor's page reads no fleet's books; a sign-in is filed under the fleet it opens on, with the role held there.
- The console shows the credit note a voided invoice leaves; a count typed without signal no longer swaps its form for the offline page; an entry typed the instant a page opens waits for the account to be named instead of being refused.

- A manager who only held another fleet’s account UUID could export that person’s Art. 15/20 package and read their account trail; both now require a seat in the active fleet (missing and foreign ids answer the same way).
- On a phone, the month’s statement actions (close, print, copy) no longer sit under each other: the period picker and the actions each take their own row, so “Copy the statement” can be tapped.
- A payment waiting for confirmation names the support address when one is configured, so the manager knows whom to write if the wait runs long.
- The console's fleet and account pages treated a TOTP-only account as having no second factor; they now show the authenticator, and closing access for a lost telephone reports the authenticator it removed.
- Manager account detail no longer claims a TOTP-only account would be stopped when MFA is required.
- The console counted the accounts a required passkey would stop in the operator's own fleet only; it counts every fleet's.
- The worker's dead-man switch is pinged again when `WORKER_HEALTHCHECK_URL` is a plain-http address on a private network; since 0.12.0 every ping was refused before it left, and the monitor would have reported a stopped worker.

## [0.12.0] - 2026-10-16

### Added

- The platform's console at `/admin`: every fleet with its size, its last entry, its managers and where its writing stands; the payments to confirm; trials and paid periods ending within a week; what came in this month. An operator records or confirms a payment, rejects or voids one, extends a trial, and suspends or reopens writing — each on the fleet's trail. `pnpm operator:grant` (and `platform-operator.js` on the migrate image) names who may open it.
- Every payment is recorded: a manager declares one from the billing page (mobile money, bank transfer or cash, with the transaction's reference), the operator is told by mail and confirms it, and every confirmed payment has a numbered receipt to print or save as PDF.
- The price follows the size of the fleet: three plans in CFA francs by motorcycles in service, a year at ten months, and paying early never costs a day.
- Each fleet has a short payment reference (`MT-` and six characters) quoted on every payment and receipt.
- A forgotten password comes back through a link sent to the account's address, good once for an hour.
- A manager invites a partner or a manager by a link to send by WhatsApp; the invitee opens an account of their own or joins with the one they have.
- A manager renames the fleet and gives the platform a contact telephone, and opens another fleet with its own books and trial.
- The day screen shows how far setting up a new fleet has come, its button bright only until a motorcycle is in service; the getting-started page walks the terms, the motorcycles, the drivers, the partners and the unlock code.
- The public site sells the product: a landing page whose day screen a visitor can try, the prices as one table by fleet size, a help page with the common questions and how to reach a person, and full terms of service.
- The platform writes its own mail: a welcome, the password link and its confirmation, a payment confirmed or not found, a trial extended, and to the operator a new fleet and a declared payment.
- A fleet whose trial or paid period ended is written to again three and ten days later, saying its books are still there.
- The operator exports every payment as a CSV file for the platform's own books.
- While writing is still open, every screen says how many days of trial or paid subscription remain once a week or less is left, and links to billing.
- A fleet manager sees, on the accounts they look after, who holds a passkey. While the platform requires one, the list names how many would be stopped at the next sign-in, and each of those accounts is marked.
- A manager can seat someone who already has an account on this fleet. Their password stays, and withdrawing them here leaves their other fleets open.

### Fixed

- Switching fleets opens the other fleet's home instead of leaving the fleets page on the previous one, and a message key spelt with a dot no longer breaks the settings pages.
- Seeding the placeholder accounts and writing the demo books set the fleet on the session, so those inserts pass row-level security.
- The nightly backup works again with fleets isolated: `mtm_backup` bypasses row-level security, without which `pg_dump` refused every table with a policy and no dump was written. It still writes nothing. The backup drill's canary entries carry their fleet.
- The bridge from release 0.2.0 or 0.3.0 runs again: its preflight no longer reads `fleet_settings`, a table those releases never had, and its rehearsal reads an account's role from its membership.

### Changed

- Signing up asks for an address, a contact telephone (optional) and reads the time zone by the countries that keep it; the fleet's acceptance of the terms is recorded.
- What a fleet may write changes only under a platform operator's actor; the `activate-fleet` and `suspend-fleet` scripts and `pnpm fleets:list` are gone, replaced by the console.
- The rail and the phone's menu name the fleet the session works in, and how long its trial or paid period has left.
- The passkey screen after signup says in plain words what the phone will ask, and what to do when it asks nothing.
- A fleet that signs up starts from the daily target its currency commonly pays (five thousand in the franc zone), and its first settings, opened from getting started, offer their reason.
- Where no mail is sent, the forgotten-password page says whom to ask instead of promising a link.
- A new fleet may write for thirty days before a payment is needed.
- A manager corrects the name, the sign-in and the password of someone who sits only in this fleet. Someone who also sits elsewhere keeps those, and only their role here can change.
- Deactivating an account withdraws this fleet only. The account can still sign in where another fleet still seats them.
- An empty day leads straight to adding the first motorcycle, and says that a driver and the day's takings come next.

## [0.11.0] - 2026-10-14

### Added

- The week's bilan shows the cash on that screen, and passkey sign-in is one ceremony.

### Changed

- The screen steps back from the figures: system face, neutral inks, one accent for the primary action (`docs/adr/2026-10-11-the-screen-steps-back-from-the-figures.md`).
- The palette is a soft taxi cab — warm charcoal grounds and one cab-yellow accent — including icons and chart tokens (`docs/adr/2026-10-14-the-palette-is-a-soft-taxi-cab.md`).
- WebAuthn accepts both loopback origins in development.
- The runtime image and toolchain are Node 26.11.1.
- oxlint, Prettier, knip, Playwright, Zod, `@types/node`, SimpleWebAuthn and the AWS S3 SDK packages move to their current exact pins.

### Removed

- Dated KISS measurement snapshots and the Phase-0 threat-model programme note, which contradicted the code; living conventions and security runbooks stay.

## [0.10.0] - 2026-10-11

### Added

- Every professional account enrols a WebAuthn passkey after the password; sign-in then asserts it. Passwords are Argon2id (legacy scrypt still verifies and is upgraded on a successful check), checked against Have I Been Pwned on choose, and sessions last thirty days (`docs/adr/2026-10-10-passkeys-argon2id-and-shorter-sessions.md`).
- Settings → Security lists passkeys, adds another, and removes one after the password is typed again; a manager reset, break-glass and erasure purge every passkey so recovery cannot leave an attacker's authenticator bound (`docs/adr/2026-10-11-passkey-lifecycle-and-recovery.md`).
- Role-gate refusals (`assertFleetManager`, `assertActiveManager`) write `AUTHORIZATION_DENIED` on the audit trail.
- Outbound HTTP is allowlisted; git history is scanned for secrets; CI image scans and workflow tokens are pinned; network zones, restore, detection and ASVS notes close the security phases (`docs/security/`).

## [0.9.0] - 2026-10-10

### Added

- The trail records each screen or fiche opened, each file exported, each sign-out and each refused sign-in or unlock, with the role held at the time, the address and the device; erasing an account clears its address and device and keeps the rows (`docs/adr/2026-10-09-the-trail-records-every-act-and-where-it-came-from.md`). Its migration refuses to run over an audit event naming an action the application does not know. The application's role may now update the address and the device of `audit_events` and `connection_events` and no other column, where it held UPDATE on all of `connection_events` before, and a trigger on each holds that update to clearing them. The role on an act and on a connection is copied by the database from the account as the row is written, so every connection carries it (`docs/adr/2026-10-10-the-database-holds-the-trails-role-and-its-clearing.md`).

### Changed

- The activity journal filters to the books, the fleet or access: fleet changes have their own chip, access is the door and the accounts (not every screen opened), a consultation names the page that was opened, and a refused sign-in or unlock says why.
- A refused sign-in or unlock names the account it was for ("for Ada") instead of reading as that person's act, and an act on someone else's account names that account beside who did it.
- Other dates or another account on the same screen are recorded on the trail but no longer counted as a new visit to that screen.

## [0.8.0] - 2026-10-08

### Added

- A cost the driver paid before handing the day's takings over — fuel, a small repair — is part of what the day earned: the slip records the notes in hand, the books record the gross and the expense together, and the drawer holds the notes.
- `docs/testing.md` maps the test pyramid and which kinds of test this repository keeps; placing a new test follows `docs/workflows/test.md` (`docs/adr/2026-10-05-tests-follow-the-pyramid.md`).
- A driver's licence is a dated paper, like a motorcycle's insurance: recorded with its expiry, flagged when it is missing or running out, and renewed as a new row (`docs/adr/2026-10-04-a-driver-licence-is-a-dated-paper.md`).
- A short day can leave what the driver still owes: the takings are what was handed over, a receivable opens for the gap with no cash leaving, and bringing it back later counts in the result of that day.
- `docs/postgres-major-upgrade.md` is the runbook for moving a stack to a new PostgreSQL major. `docker/database-snapshot.sh` writes what is compared before and after it — a row count and a digest per table, every column, constraint, index, trigger, function, grant and role, and no row — and `pnpm ops:pg-major-rehearsal --from <release>` rehearses the whole move on a throwaway stack, the refused deploy and the way back included.

### Changed

- **The stack runs PostgreSQL 18.6, and a deployment on PostgreSQL 17 is moved by hand before this release starts.** Deployed over a PostgreSQL 17 volume, `db` refuses to start and says why, and `migrate`, `app`, `worker` and `backup` never run: the books are untouched, and the previous release still starts on them. The move is a backup and a restore, with the old volume copied aside (`docs/postgres-major-upgrade.md`). The database volume is mounted at `/var/lib/postgresql`, the backup image carries the PostgreSQL 18 client, and a development database is dropped or carried across the same way.
- The application is four places — the day, the money, the fleet and the reports — in the phone's bar, the rail and the menu, where it was sixteen destinations in five groups; on a phone a place's other screens are in its title row (`docs/adr/2026-10-08-four-places-and-figures-added-up-as-a-book.md`).
- Sums read the way a cash book adds them: exact amounts down a column, each line's change against the period before beside it, the total under a double rule — on the overview, the week, the month, the performance, the cash book, the debts and the capital — where tiles wrote each figure compacted and then exactly.
- Motorcycles and drivers are compared in tables, a row each with a bar under every rate, on a phone as on a desk: the month's statement, the performance screen and profitability, whose eight-figure cards per motorcycle are gone.
- A motorcycle is drawn by its number on a plate wherever it is listed, and on its own page beside its make and model.
- The day's screen opens on its total, its arrows are the two ends of the week's strip, a card waiting for an entry is a third shorter and says "uninsured" without a second button, and each account's balance that evening sits with the count made against it.
- The overview leads with the cash and the period's sum, then one line for each thing that wants attention — papers, days to record, late tasks, late debts — each leading to the screen that deals with it.
- The cash book, read with both accounts, writes a movement as one line with its split under it: a day's takings and a transfer are no longer two lines each.
- The week on a phone is a grid of motorcycles by days, with each day's total under its column.
- A change in money beside a sum is written exactly, like the sum ("+522 400 FCFA", not "+522,4 k FCFA"), as is what a day set aside for maintenance in the week's grid on a desk, and a negative figure carries the minus sign rather than a hyphen, so a column of signed amounts lines up.
- A middle dot between two facts ends a line rather than opening the next one, and a debt's due date stays on the line of its label; on profitability, where a motorcycle stands on paying back its launch is a line under its row instead of a narrow column broken on three lines.
- A partner's reading of the day names each motorcycle by its plate, as the manager's cards do, and the month's statement no longer draws every debt in the colour that means late.
- Performance labels are plain words: collected, target, rate, capacity.
- Production examples prefer `{app}-files.{base}` for the object-store host (`FILES_DOMAIN` / `STORAGE_PUBLIC_URL`) so a shared apex DNS wildcard covers it and two apps on one host never share an ambiguous `files.` name.
- Papers that cannot wait — motorcycle and driver — are one banner on Today, the fleet and the overview; a motorcycle's insurance and a driver's licence each open with their dates (and the insurance payment) before the rest of the papers list.
- The object store is RustFS 1.0.1.
- The runtime is Node 26.10.0 and the package manager pnpm 12.9.1, each written as one exact version in every place that names it (`mise.toml`, `.nvmrc`, `engines`, `packageManager`, the image). The image installs pnpm with npm, since Node no longer ships corepack.
- The worker and migrate images install with pnpm, each from a lockfile of its own. No `package-lock.json` is left, and what `.npmrc` held is in `pnpm-workspace.yaml`, where a dependency's install script is now allowed or refused by name.
- The compiler is TypeScript 7 and the linter is oxlint, with the repository's own rules as its plugin and the layer table held by a test that runs the linter. `pnpm check:static` takes about ten seconds where it took thirty to fifty.
- `pnpm check:layers` reads TypeScript through swc, and finds the same graph.
- `pnpm check:duplication` runs jscpd 5 against a ceiling of 1.25 % of lines, set on its own measure of the tree (1.05 %); jscpd 4 read the same code at 0.74 % against 1 %.
- End-to-end tests run through `scripts/playwright.mjs`: the browser is read from the user's Playwright cache, a run with none says how to install one instead of downloading it, and `pnpm e2e:install` installs Chromium alone.
- Dependabot opens its pull requests on Monday at 05:00, Paris time, for every ecosystem, minor and patch releases grouped, and reads the composite setup action as well as the workflows.
- A release scans its images with Trivy 0.75.0, named in the workflow rather than left to the action's default.
- Next.js 16.3.8, next-intl 4.14.9, pg 8.23.1, nodemailer 10.0.14, the AWS SDK 3.1146.0, Vitest 5.0.3, jsdom 30.1.2, knip 6.39.0, dependency-cruiser 18.5.0, lint-staged 17.6.0 and dotenv 18.0.5.

### Removed

- ESLint, typescript-eslint and the ESLint plugins. Two of their refusals do not exist in oxlint and are gone from the one file they could reach, the service worker: a parameter named twice, and an octal literal.

## [0.7.0] - 2026-10-03

### Added

- A manager can count an account on a day: the books are read at that moment, the gap is posted as an adjustment (or nothing is posted when the drawer matches), and the count can be corrected or voided from its page.
- Settings → Activity lists who changed what and who signed in, newest first, filtered to the books or to access, each row opening the fiche.
- Closing the books names the accounts that were not counted on the last day of the period, with a link to count them, and the day's card shows the gap beside what was counted.
- A cost can be recorded on credit: it counts on the day of the purchase, a supplier debt is opened for the same amount, and cash leaves only when that debt is paid.
- Money borrowed arrives in an account and is owed back: it is a liability like a supplier bill, not a partner's contribution, and cash leaves when it is repaid.

### Changed

- A figure typed as money is stored from its digits, not from a floating-point product of those digits.
- A day's counts read as lines of that day: the account, what was counted, the gap under it and its reason, and an account not yet counted offers "Compter" on its line.
- A row of Settings → Activity names the act and what it was done to, then who and when; a sign-in wears no badge, and a row's title runs to two lines before it is cut.
- A cost on credit reads its settlement as on credit beside the supplier debt it opened, and that debt states its initial amount once.
- Closing's warnings count the days and the accounts they name, and the links under them name each one.
- `pnpm check:duplication` runs in `pnpm check:static`, so cloned source fails the check.
- ESLint reads every file on every run, so a type that changed in another file cannot pass the check on a cached result.
- Integration and end-to-end suites clone a disposable database per worker and run in parallel locally; CI keeps eight shards and two workers on each two-vCPU job.

### Fixed

- A count is refused when recording, correcting, voiding or restoring it would move the books a later count of the same account was compared with. A movement about a day already counted is still recorded, and the count's page says the books are no longer what was counted.
- A count reads the lines about the days through the one counted that still stand, so a correction or a void already on the books is not posted again as a gap.
- The supplier of a cost on credit stays the party of its debt; another name is a correction of that debt.
- A debt cannot fall due before the day it was contracted, on the form and on a write still queued on a phone.
- The activity journal, read through one row, returns the run that ends on that row unbroken, and its export names the count behind a count's gap.
- The cash loan's rules are applied by the migration after the one that adds the type, so a deploy no longer stops on an enum value used in the transaction that created it.

## [0.6.0] - 2026-10-03

### Added

- A pegged fleet can check the parity both ways in Settings → Opération, and the contribution form (and its correction) names the amount received the peg implies, offers to fill it, and warns when the two figures disagree.
- An advance collected out of the day's takings can be paid into the cash box or the maintenance fund: the day's slip offers the account, and the repayment is written with the takings as one operation.
- `pnpm storage:setup` creates the photographs bucket once per store (idempotent), and `pnpm check:full` runs it before the end-to-end suite so a fresh RustFS volume does not hang every attachment upload.
- A trend over more than two years is drawn a bar per quarter, and over more than six a bar per year, on the overview and on performance; the bars still add up to the period's total.
- An advance paid back on its own on a day — from the day's card or the advance's page, into either account — reads beside that day's takings for the manager and the partners, apart from one collected out of the takings.
- Settings → Rappels et alertes sets how many days an ended immobilisation is still offered to a repair bill (thirty until changed; migration `20261002100000_the_repair_bill_window_is_a_setting`).
- An advance can be written off, from its page or from its driver's leaving:
  it is no longer owed nor counted in the capital's net worth, no cash moves,
  who and why are kept, and reverting it from the history makes it owed again.
- Marking a driver as gone lists their open advances, each to keep open,
  write off or collect now, and their open tasks, ticked to be closed with it.
- Taking a motorcycle out of the fleet lists its open tasks, ticked to be
  closed with it.
- The morning job opens a task to renew each insurance entering its warning
  window, due on its expiry day and marked as created automatically; recording
  the new insurance closes it.
- An insurance expense on a motorcycle offers to record its new paper, the
  form opening with the kind and the day already filled in.
- A motorcycle off the road (at the garage, waiting for its papers, after an
  accident) is a dated stand-down with a reason, declared, ended, corrected or
  voided through the services, with its trail and its revert; the fleet's
  pages derive "Au garage" from it.
- A driver's suspension is a dated period of its own, and "suspended" is
  derived from it: their motorcycle has nobody on duty on those days, and
  takings recorded then are attributed to nobody.
- The working week is stored and dated, one kind per weekday (the driver owes
  the takings, the driver keeps them, or the motorcycles rest), and a
  motorcycle's target and maintenance share are dated terms; a change says
  from when, so a closed period keeps what was asked of it.
- Settings → Rappels et alertes edits the three reminder hours (a change applies
  from the next day, and the page says from when), how far ahead a paper, a
  task and a debt are flagged, the papers every motorcycle must carry, how far
  back the catch-up list looks, the report thresholds, the takings
  confirmation rate, the default language and the mail sender's name, each
  with a reason, on the trail and revertible.
- Settings → Exploitation edits the fleet's time zone, its peg and — while no
  amount is recorded anywhere — its currency, which is then locked with the
  reason shown.
- A motorcycle is taken off the road, and put back, from its own page and from
  the day ("It rode", "Off the road (papers)"). Taking it off opens the repair
  task; putting it back can mark that task done and opens the repair expense
  on that immobilisation. A repair, parts or maintenance bill can name the
  immobilisation it paid for, and both pages show the link and what it cost.
- A driver's page suspends them, lifts the suspension, corrects it and voids
  it, with the history.
- Settings → Exploitation edits the working week from a day — the driver owes
  the takings, the driver keeps them, or the motorcycles rest — and keeps the
  earlier weeks.
- A motorcycle's target and maintenance share say the day they apply from, and
  its page lists the terms it was given.
- The day's slip can collect an open advance out of the money handed over. The
  total is typed once, the repayment is carved out of it, and the takings and
  the repayment are recorded together or not at all. Each record names the
  other, and the day shows the repayment beside the takings.
- The business has a first day, set in Settings → Exploitation with a reason.
  Every calendar, report, export and the first closing stop there. A fact
  dated before it is refused, on the form and in the database, and a day
  before it says when the activity begins.
- One list, "Days to record", is what Today, the overview, the week, the month
  statement and performance show. Each day opens its own screen.
- A motorcycle's page and a driver's page show their figures for the period in
  the address, and open an expense, the days, the advances or a new advance
  already filled in for them.
- Closing has its own page. A partner can read it; only a manager closes.
- Changing the fleet's time zone, currency or peg, writing an advance off, or
  undoing one of those from the history, asks for the password again.
- A photograph is kept without the location and the other details the phone
  wrote beside it.

### Changed

- The day's screen is titled for the day it shows — "Aujourd'hui", "Hier", then the weekday — and the phone's bar writes that day's date; the "Hier" button, which led where the arrow beside it leads, is gone.
- The week's dates and the statement's month are written between the arrows that step through them, so on a phone the week's total starts two rows higher; on paper they stay under the title.
- On a phone a motorcycle's week joins the days that say the same thing into one box ("Réparation" once across five days, not cut five times), and on a desk a six-digit total keeps its currency on its line.
- Tiles that share a row keep their labels and figures on the same lines, on every report: the "i" beside a label no longer takes 44 pixels of a phone tile's width, and a label that is a link is a line of text rather than a box.
- An empty list no longer repeats the button its page's header already offers, the debts' sections no longer repeat the totals of the tiles above them, and the week's, the statement's and the overview's tiles read "Recettes", "Dépenses", "Résultat" without the period the page is titled with.
- The expenses' count is the line under their total rather than a tile of its own, the overview counts the fleet as a number, and its tile for late tasks opens the task list.
- On a phone the day's week summary sets collected against owed side by side, a search box's long placeholder ends on an ellipsis, and Settings → Exploitation writes the week in force one weekday to a line.
- The sign-in screen no longer says "Accédez au suivi de la flotte" under a wordmark that already says it, the statement's cash line is worded as the overview's and the cash book's, and "Enregistrer" carries a check mark on no form.
- On a phone the screen's name is said once: the page title first, the bar's name only after it has scrolled under, day/week/statement share one stepper, paper alerts and the uninsured card line no longer stack a second banner above the takings, and a pinned save grows to the bar's free width.
- CI cuts wall-clock without dropping tests: Playwright and the services integration suite each run as eight shards on disposable databases, unit coverage stays one job, services coverage floors are held on the merged shard maps, and the static check runs its independent groups in parallel after `prisma generate`.
- The product's own work is proprietary: all rights reserved, with no grant to copy or redistribute it. The footer names that licence `UNLICENSED`.
- A password that is a common word, a run of keys or the account's own identifier is refused, and one already stored sends its holder to choose another before the books open.
- A flood of sign-in, unlock and password checks is turned away before it is written down, and a window that fills or a flood that is shed leaves one log line a minute.
- Voiding an immobilisation marks its follow-up task done; bills already recorded stay on the books and are corrected from their own page.
- Each production container has a CPU ceiling, so one of them cannot take every core of the host.
- The end-to-end suite seeds and types a password of its own when the checkout's `SEED_PASSWORD` is one the books refuse as guessable, instead of stopping at the change-password screen.
- The end-to-end suite refuses a server already answering on its port rather than testing the build that server was started on; `E2E_REUSE_SERVER=1` keeps one up between runs.
- The end-to-end suite passes on the first of the month: the expenses list is read for the day the repair was recorded on, not for the month under way.
- The bridge rehearsal plants a row for every precondition the preflight names, the guessable-password one included, so it reaches the crossing again.
- A form that records cannot be typed in or sent before the page's scripts have arrived: on a slow connection a date picked that early used to go back to today as the next field was filled, and the expense was recorded on the wrong day.
- An entry the server takes while its page is being left is written down as settled before it is removed from the device, so the page that follows cannot show it in neither the list nor "on this device".
- The web server no longer prints an error for a page or a prefetch its reader abandoned (`The destination stream closed early.`): a phone losing its network mid-page is not a failure, and the log keeps its error lines for what is one.
- A transaction sends its statements to the database one at a time, so `pg` no longer warns that a query was sent on a busy connection, and a read with two relations inside a transaction does not depend on a queue `pg` removes in its next major version.
- Provisioning is one run: `pnpm --filter @mtm/database run provision` and the migrate image grant the application role, write the operating terms and grant the backup role in one process instead of three, and `pnpm db:seed` no longer provisions again — `pnpm db:reset` provisions before it seeds.
- One rule says what each motorcycle owes each day, and the day's screen,
  its total, the catch-up list, the week grid, the evening reminder, coverage,
  performance, driver performance and the fleet counts all read it: a
  motorcycle at the garage, on the driver's day or on a rest day is listed
  apart with why, asked nothing and reminded of nothing, and a day with
  nobody on duty counts as a loss without anyone typing it.
- The migration carries the books across: a motorcycle IN_REPAIR or GROUNDED
  becomes an open stand-down from the day its status last changed, a
  SUSPENDED driver an open suspension, each motorcycle's target its first
  terms and the working days the first week, all on the trail.
- The motorcycle's status offers only "En activité" and "Vendue", the
  driver's only "Actif" and "Parti", and the one-tap "au garage" answer is
  gone from the day's cards.
- A target changed on the motorcycle's form applies from today, and takings
  are judged against the terms of their own day.
- The reminders run every day and speak only on a day the week in force makes
  due.
- The end-to-end database is seeded with every day due, so the suite reads
  the same whatever weekday it runs on.
- A repair, parts or maintenance expense is paid from the maintenance fund
  unless the manager picks another account, on the full form and on the day's
  quick expense, which now shows the account.
- An expense that would take its account below zero is warned about before it
  is saved and again beside its confirmation; it is still recorded.
- The tasks of a motorcycle gone from the fleet or of a driver who left no
  longer count on the day's screen, the overview or the morning reminder.
- A driver who left is named "(parti)" on the advances they still owe, and
  their page lists each advance; an advance dated after they left is refused.
- The debts export gains the day and the reason of a write-off.
- What a manager tunes is stored in a `fleet_settings` row (migration
  `20260927080000_what_a_manager_tunes_is_stored`, written with the figures
  the code held) instead of literals in the code.
- The time zone, the currency and the peg are read from the `operations` row;
  the migrate step seeds a database with no terms and no longer rewrites them
  on every deploy, and a trigger refuses a new currency once any amount exists.
- The worker reads the reminder hours at the first look of each of the fleet's
  days, and catches an evening reminder up until 09:00 the next morning and the
  morning one for six hours, whatever their hour.
- Mail goes out under the sender name from Settings; `SMTP_FROM` gives the
  address only.
- A day with nobody on duty offers "Assign a driver". The day already counts
  as a loss, so nothing asks anyone to type that.
- A motorcycle on the road with an expired insurance offers "Off the road
  (papers)" in one tap, on its card and in the papers alert.
- Takings on the driver's day or a rest day are opened on request and count
  with no target, so a short figure there asks for no reason.
- Once any amount is recorded, the time zone locks, as the currency already
  did. A report of a week already written cannot move because the zone did.
- The menu follows the day: today, the week and the month, money, the fleet,
  the analyses. The debts screen is "Debts and advances", and one name is
  used for each figure: cash, the cash box, the maintenance fund, debts,
  advances, the operating result, a motorcycle's direct margin.
- The operating result is the takings, minus the operating expenses, minus
  the advances written off in the period. The overview says where it comes
  from, and a motorcycle's own figure is its direct margin.
- Every motorcycle, driver, partner, debt and day a screen names leads to its
  own page, and a link to a report carries the period it was read for.
- "Since the start" begins on the first day and is no longer cut at a year.
  A long period is drawn one bar a month.
- The cash book's export is "Movements (CSV)". "Journal" names the logbook.
- An API write that names no origin is refused. Reads, including the health
  checks, stay open.
- The bridge rehearsal accepts the conversion that dates the working week and
  each motorcycle's first terms, and the trail that records it. It still
  stops if any money, balance or account moves.

### Removed

- A connection no longer names a city or a country. The migration drops those
  columns, and a place already stored goes with them; a session is recognised
  by the address and the device.
- A failure is no longer sent off the machine. `SENTRY_DSN` is not read. What
  reaches someone is the JSON log, the worker's dead-man switch and the
  backup's ping.

### Fixed

- A release on this private repository still publishes the scanned image digests and the GitHub Release when GitHub cannot store attestations (Enterprise Cloud only); the attest steps no longer stop the tags.
- An explanation behind an "i" opens under its label, across the tile; on a phone it used to open beside the label and print over it.
- A zero is never written with a minus sign: the overview's line for fleet costs no longer reads "-0 FCFA", and its amounts are no longer broken between the number and the currency.
- A late debt's row no longer breaks its second line one syllable at a time, a motorcycle at the garage keeps its plate whole, and a driver's row with an open advance shows the motorcycle and the date in full, the advance named under its amount.
- The overview's link to the month's statement reads "Relevé : octobre 2026", not "Relevé de octobre 2026".
- The static check loads the services' vitest config without a database, so knip on CI no longer fails the quality job for missing `DATABASE_URL`.
- The images CI job no longer asks setup-node to cache a pnpm store it never creates, which was failing the job after a green backup drill.
- Seven CodeQL findings the gate was failing on: trailing `/` and `=` stripped without a repeating regex, the client-directive scanner and path globs hardened, and a storage event in a DOM test built without a two-argument `StorageEvent` call.
- An agreed half day, exactly half the target, is recorded without asking
  for a reason.
- The current day is counted as missing from the evening reminder's hour
  set in Settings, not from the morning.

## [0.5.1] - 2026-09-27

### Changed

- The build line sits centred at the foot of every screen: at the bottom of
  a short page, after the content of a long one, and never inside the page.
- The bridge to the baseline accepts production's own history, 0.3.0's
  migrations and `20260927000000_transfer_groups_balance` as commit `08c3f78`
  applied them, instead of refusing it.

## [0.5.0] - 2026-09-27

### Added

- `pnpm db:bridge` (the migrate image's `bridge.js`) carries a database
  migrated by 0.2.0 or 0.3.0 across to the baseline, passwords, PINs and every
  row included, after a read-only preflight; `pnpm ops:bridge-rehearsal`
  proves it on books the old releases wrote themselves.
  `docs/crossing-to-the-baseline.md` is the runbook.

### Changed

- A takings correction below the day's target is refused on the form when it
  gives no reason, instead of being queued and refused at sync.
- A refusal raised by a database trigger counts as permanent: the device stops
  retrying it and shows it.
- The change history, the attachment list and every list of the fleet are
  read by a named person, bounded, and never hand a partner an object key.
- Production's crossing checks, before it starts, every row a migration after
  the baseline would refuse; a new CHECK keeps the audit trail's actions to
  the domain's vocabulary.
- Compose passes `SMTP_SECURE` and `SMTP_REQUIRE_TLS` to the app and the
  worker; a `SENTRY_TRACES_SAMPLE_RATE` that is not a number from 0 to 1 stops
  the start.
- A partner who opens a manager's form lands on the screen it adds to.
- Form labels are one set (`field.*`) and enum labels one shape; 53 duplicate
  labels are gone.
- The browser receives only the message namespaces its components read
  (about 17 KB less on every page), and every message key is checked when the
  app is built.
- Numbers in the copy (password length, PIN digits, session and re-sign-in
  windows) come from the rules that set them, never from the catalogue.
- A page view is counted when somebody arrives on a screen, not when a link is
  prefetched.
- The display face no longer swaps in under the reader (the cash book's
  layout shift fell from 0.19 to 0.10 on a desktop).
- A partner who opens a manager's page is sent to the screen it belongs to.
- Every form's action answers the same way, and a refusal of a hidden field
  now shows on the form instead of disappearing.
- A refusal the database will repeat answers 409 instead of 500, so a device
  stops retrying it.
- A queued entry the server never answers after five replies is marked
  refused (`sync.unanswered`) instead of being sent for ever.
- The proxy no longer loads the services to read the storage origin: its
  bundle fell from 1.06 MB to 228 KB.
- The images that run carry no package manager: no known advisory is left in
  them (Trivy), and each is 20 MB smaller.
- The README is short; running the stack in production is in
  `docs/operations.md`.
- Every service a person reaches takes the person and their role, and refuses
  the wrong role itself; the web app's own checks stay in front of it.
- A revert is answered the same way when it is sent twice, like any field
  write, and a revert of a master-data change can itself be reverted.
- The database refuses a second posting of a record's line, a transfer whose
  two legs fall on different days, and a foreign transfer added to a
  contribution after its line is posted.
- The audit trail keeps only the columns its own table says it keeps.
- A motorcycle leaves the pickers, the dashboard's fleet and the capital
  screen on the day it leaves service; takings are still due that day.
- Every list of the books takes a limit and pages one way.
- The export's foreign amounts carry their minor-unit exponent.
- The migrate image refuses to deploy onto a database that still holds the old
  migration history, and names the bridge.
- An account's language is named by whoever opens it; the schema no longer
  defaults to French, and `account:bootstrap` needs `--locale` when more than
  one language is installed.
- Erasing an account's personal data also removes its sessions and trusted
  devices.
- Password digests are stored as PHC strings (`$scrypt$ln=…,r=…,p=…$salt$hash`);
  a digest in the old format no longer signs in, so an account made by 0.4.0
  needs a password reset; `pnpm db:bridge` rewrites the digests of a 0.2.0 or
  0.3.0 database losslessly.
- `MTM_SCRYPT_COST` is refused wherever `MTM_REFUSE_INSECURE_PRODUCTION` is
  set, and can only lower the work factor.
- The application no longer creates its storage bucket: the operator creates
  it once, and a missing bucket shows as `storage: false` in `/api/health`.
- The French catalogue follows French typography (narrow no-break space before
  `? ! : ;`, typographic apostrophes and quotes).
- A page with nothing waiting to be sent loads neither the queue's database
  nor its validation code.
- A photograph whose upload ticket carries no usable lifetime waits out a
  backoff instead of asking again at once, and a forced drain no longer sends
  the same entry twice.
- The change history is drawn on the server, and a person who may not revert
  never sees the revert control.
- Error reporting runs on Sentry 11 with every data-collection category
  switched off, and a traced request still leaves as one scrubbed
  transaction; prettier 3.9.9 and newer release actions.

### Fixed

- A download link is signed only for an object key the application minted.
- The drivers list no longer reads every ride of every driver.
- "Sign out everywhere" reports a failure instead of announcing success when
  no session was closed.
- The backup drill runs again against the current schema.
- The expenses export narrows with the search, as the screen says it does.
- Ending an assignment keeps the rule its siblings have: no ride past the
  motorcycle's or the driver's last day.
- The upload caps read by author through an index again.
- The migrate image builds again and writes the operating terms it is asked
  to (0.4.0's could not build).
- Two managers deactivating each other at the same moment no longer deadlock.
- A burst of wrong unlock codes no longer fails on a device already forgotten.
- Mail counts as configured only when the SMTP options it would send with are
  complete, so a digest is never marked sent with nobody reachable.
- A zero-byte file is refused with its own message instead of the one for a
  missing file.
- `Accept-Language` is read by its weights.

## [0.4.0] - 2026-09-26

### Added

- The transfer between accounts and the manual adjustment have pages of their
  own, reached from the cash book's header, instead of a card under the journal.
- The new-expense page lists the last expenses under the form, each opening its
  page, so a cost just saved is one tap from its receipt.
- A record that was voided and replaced says so and links to its correction;
  the successor links back to the original; list rows badge a correction as
  well as a reversal and a cancellation.
- A correction waiting on the device is listed on its record's page, and an
  advance collected on the day is listed under the day's entries.
- The capital, performance and profitability screens open on one emphasised
  figure; compact figures carry their exact amount for a phone reader.
- The day's entry restates the date it records for when it is not today, and
  Enter saves a partial amount.
- Every report section fails on its own with a way to load it again, rather
  than taking the whole page down.
- A test reads the browser console on every screen: a hydration mismatch or an
  invalid-nesting warning fails the suite.

### Changed

- The 49 migrations are replaced by one baseline, `20260927000000_baseline`.
  **A database migrated by 0.3.0 or earlier does not upgrade in place**:
  `migrate deploy` would apply the baseline onto tables that already exist.
  Such a database is rebuilt, or its history rewritten by hand once its schema
  is proven equal to the baseline's.
- The fleet's operating terms (currency, time zone, day rate) are written from
  the domain after provisioning, by the migrate image, `pnpm run provision` and
  the seed, and no longer spelled in SQL.
- `pnpm check` is the one static verdict, each step timed: it now holds the
  layer rules, dead exports, the ADR index and the image pins; `pnpm check:ops`
  builds the four images and runs the backup drill.
- Shared dependency versions live in one pnpm catalog, and the version number
  in the root `package.json` only.
- Every date input is the locale-aware `DateField`, bounded by the fleet's
  today unless it is a plan; a raw date input is a lint error.
- Every form page pins Save above the phone's bottom bar; a form inside a
  disclosure keeps its actions in flow; every save is confirmed by the toast.
- Selects, the change-reason field, the refusal alert, the progress bar and
  the bottom sheet are one component each; separators and empty choices are
  catalogue keys.
- The offline page sends a partner to the overview and a manager to the day.
- The weekly digest setting lives under Notifications.
- The focus ring follows a control's own corners; the sticky header, bar and
  save bar are opaque rather than blurred; the browser's safe-area insets are
  honoured.

### Fixed

- Every report page hydrated twice: the help control (a `details`) sat inside
  a paragraph, the browser closed the paragraph early, and React rebuilt the
  page on the phone after painting it.
- One-tap forms (a task marked done, a session revoked) posted with no network
  replaced the screen with an error; they now refuse in place and show that
  they are pending.
- The toast no longer covers the undo bar on the day's screen, nor the Save
  button it answers.
- A held button is drawn in the quiet ink rather than faded, the danger
  button's ring and the placeholder text meet their contrast floors, and a
  saving button's spinner still turns under reduced motion.
- The settings glyph is a cog, not a sun of rays around a disc.
- Signing in after a work-factor upgrade refuses a third password digest that
  landed before the session opens — "we rehashed" alone is not enough.
- A queued form that leaves the screen, or is superseded by a newer send, keeps
  what was typed and the busy flag of the send still in flight; a refusal
  already taken out of the queue is not rewritten as still queued.
- A photograph that backs off after `attach` announces when it may go up again,
  so the wake timer drains it while the phone stays online — the same way
  entries already did.
- Reverting a revenue or sale locks the live row's motorcycle, not the
  predecessor's, so a correction that moved the day to another bike still voids
  under the right lock.
- Reverting an assignment, a paper or a logbook entry refuses a date ahead of
  the fleet calendar, and an overlapping assignment surfaces as the catalogue
  overlap rather than an internal error.
- The dashboard's debts card help names both supplier debts and advances; a
  motorcycle's "see its profitability" link opens that motorcycle's card.

- The change-history lineage migration backfills `lineageId` with user triggers
  off, so a voided document (or a sale/payout that freezes every column) no
  longer refuses the update and blocks deploy.
- Signing in re-checks the password digest before the ninety-day session opens,
  so a password rotated while verify was in flight cannot leave a session for
  the old secret.
- Reverting a contribution restores its foreign-currency amount and fees from
  the voided predecessor, not only the operating-currency figure.
- Reverting a motorcycle or driver edit runs the same service-window, sale and
  anonymisation checks as a normal edit, and closes open assignments when the
  restored facts say they left.
- A queued form that leaves the screen during the foreground wait keeps a
  server refusal on the device for the sync badge, the same way a one-tap hold
  already did when released as detached.
- Correcting a contribution sent from abroad shows its foreign amount and fees
  and keeps them on the corrected record, rather than silently dropping the
  transfer.
- Correcting a driver advance starts from the account it was paid from, not
  the cash box.
- Correcting an expense on a motorcycle since sold, an old driver-advance
  expense, or an advance to a driver who has left shows the motorcycle,
  category or driver it actually names instead of the first one in the list.
- Ending or starting an assignment, and recording a sale, on a day the fleet
  has not reached names that day in the refusal, like every other date field.
- With tracing sampled, a transaction's name, its spans' descriptions and their
  attributes are scrubbed like an error's, so a Web Push endpoint or other URL
  no longer reaches the error tracker.
- A correction sent twice at once answers the second as a duplicate instead of
  a refusal, and a mutation id already spent on another record is refused as
  a correction rather than answered as a duplicate of it.
- A revert's history shows the record it replaced, and a revert can itself be
  reverted.
- Correcting a sale refuses a request naming another motorcycle, and restoring
  a sale is judged like recording one, with a message rather than a database
  error.
- Reverting the end of an assignment refuses to put a driver who has left back
  on a motorcycle, or anyone back on a motorcycle that has left the fleet, and
  answers an overlap with the next rider as the usual overlap refusal.
- An assignment on a motorcycle that has since left the fleet ends on the day it
  left: a new driver or a handover is closed there, and a standalone assignment
  left open or ending later is refused.
- On the day a motorcycle is sold and leaves, the capital screen counts it once
  — in the cash that received its price — and no longer in the fleet's value too.
- A password changed while a sign-in or an unlock with the code is completing
  can no longer leave a session open for the retired password or code.
- The assignment an anonymisation closes, and operating terms healed back to the
  compiled ones, say why in their history instead of showing no reason.
- Re-running the development seed no longer reactivates a closed account or
  changes an existing account's name or role.
- The Today screen, a one-tap entry past its undo window and the photo picker
  keep a refusal that arrives after they are gone on the device for the sync
  badge, instead of dropping the entry or the photograph unseen.
- A day that has the shape of a date but is not one (a 30 February) — on an
  entry waiting on the device, in a refusal's message, in the closing preview —
  is read as no day, instead of breaking the screen that shows it.

### Security

- Wrong passwords sent by someone else no longer lock an account's holder out:
  the eight guesses count per account and per address, under a ceiling of 100
  for the account across every address.
- Changing a password, a manager's reset and the break-glass reset remove the
  account's push subscriptions, so a lost phone stops receiving reminders.
- A new sign-in handle or address asks for the password again.
- IPv6 clients are throttled by their /64, and a sign-in password longer than
  any that can be set is refused before it is checked.
- An account's history cannot be reverted by a manager from its audit trail.
- A document on a voided record, or on a record in a closed period, can no
  longer be withdrawn; a driver whose personal data was erased takes no new
  document.

## [0.3.0] - 2026-09-25

The product, redrawn figure-first and made complete. Every screen leads with the
answer it exists for, explanations fold behind an "i", lists are rows that open
a page of their own, and every form has a page. New: the papers of each
motorcycle and their expiry, tasks with recurrence, a logbook with photographs,
the week as a grid, a printable monthly statement, the day or the week copied as
text for the partners, drivers' performance, and a morning reminder of what
needs doing. Corrections are edits with a history, and settings are one subject
per page. Operations moved out of this repository. Verified with
`pnpm check:full` on an isolated database before every merge (the whole
end-to-end suite, 104 tests, on the final `main`).

### Added

- Papers of a motorcycle — insurance, registration, inspection, road tax,
  other — with their issue and expiry dates, each read as valid, expiring
  within 30 days, expired or unknown; a motorcycle on the road with no
  insurance recorded is flagged. The fleet, the overview and the day's page
  list the motorcycles riding with a paper expired or missing.
- Tasks: one-off or recurring every week, month, quarter or year, attached to
  a motorcycle, a driver or neither. Done in one tap from the day's page or
  the task list; a recurring task, once done, comes back at its next date.
- A logbook: dated notes — incident, maintenance, driver, paperwork, general —
  attached to a motorcycle, a driver or the fleet, with photographs, read on
  the day, the motorcycle's and the driver's pages and in one journal.
- The week as a grid of motorcycles and days, with a day not recorded never
  drawn like a day with no takings; the month on one printable page; the day,
  the week and the month copied as text ready to paste in a conversation.
- Drivers' performance: days worked, absences by reason, takings against the
  target, over the period and on each driver's page.
- A morning reminder (07:30 on working days) of the tasks late or due that day
  and of the motorcycles riding with a paper expired or missing; silent when
  there is nothing to do.
- A page for every motorcycle and every driver, and for adding one; a page for
  a new expense, debt, contribution and payout; a page per account and one to
  open an account.
- Corrections are edits: a record changed on screen is voided and replaced
  under the same lineage, dated the day of the correction, with a reason; every
  record and fiche shows its history, and a revert is itself recorded.
- The history of successful sign-ins and unlocks, with an approximate place
  when an offline GeoIP database is configured.
- The day's screen shows its week under the title, one cell per working day.

### Changed

- Navigation by activity — the daily record, the fleet, the reports — in the
  rail and the phone's menu alike; the phone's bar holds four destinations and
  the menu; the navigation label, the phone's header and the page title are one
  word ("Aujourd'hui", "Synthèse", "Motos").
- Every report leads with its headline figure; one period control replaces two
  rows of presets; the search is one line; exports fold into one menu.
- Lists are rows that open the record's page, where documents, corrections,
  the void and the history live; no form is inline in a list any more.
- A recorded motorcycle on the day's page folds to one row; the day's total
  leads; moving between days fits one line on a phone.
- Settings are one subject per page: profile, security, notifications,
  accounts, operation, personal data.
- The production Traefik edge is owned by the host platform.

- Next.js 16.3.6, and patch releases of dotenv, Sentry and the S3 SDK.

### Removed

- The "Mise en route" checklist: a fleet with nothing to record is told so,
  with the one next step.
- The operations runbooks, the edge rehearsal and the production tooling
  (`pnpm prod:bootstrap`, `check:prod`, `smoke:prod`) moved out of this repository, to the operator's platform repository.

## [0.2.0] - 2026-09-25

The screens, reworked after a review of every one of them on a phone and on a
laptop: a form never loses what was typed, amounts and labels read whole, every
record's page names its kind and lets it be corrected, the queue says what it
holds and why something was refused, the reports explain their own words, and
setting up a fleet, selling a motorcycle or collecting a debt takes fewer steps.
Also the managing-partner role, a check that the archived backup identity still
opens what production writes, and query statistics on the production cluster.
Every pull request was verified with `pnpm check:full` on an isolated database
before its merge, and CI ran green on each.

### Added

- `docker/verify-backup-identity.sh` asks a running stack whether the age
  identity you archived still opens what it writes — the one failure a healthy
  backup run cannot report, since encrypting to a public key succeeds whoever
  holds the other half.
- A record's own page says what kind of record it is above its title, labels
  the amount, links back to the list it belongs to, and offers the same
  corrections as that list: every kind can be voided there, and an expense
  completed; a day's takings and an expense also list the journal lines they
  wrote, account by account.
- The adjustment form reads the entry back before it is saved — "+6 000 FCFA
  sur Fonds d'entretien" — and its two directions say what they do to the
  account.

### Changed

- The journal names every movement by its kind — "Dépense — Pneus",
  "Transfert — Pneus mis de côté" — and a cancellation reads on two lines:
  what was cancelled, then why.
- The cash book's variation sits with the period's balances, and the eight
  CSV links fold behind one "Exporter" on the statement card.
- The expenses screen opens on the month, like the cash book; "Compléter" on
  a row appears only where the supplier is missing, and says "Ajouter le
  fournisseur".
- The transfer and expense forms take every tap on "Enregistrer" and say which
  field is wrong, instead of greying the button out; choosing the account a
  transfer leaves swaps the one it goes to.
- Search fields say what they search, a term in force shows as a chip that
  lifts it, and a search with no match says so instead of "nothing to show".
- Tapping the header's pending badge lists what is waiting on the device —
  kind, amount, day and the words typed — with when the queue tries next and
  an "Envoyer maintenant" that sends at once, backoff or not; an entry still
  inside its undo window is never sent early.
- A partner's header carries a badge for a photograph the server refused,
  with the reason and the two ways out, read from the device alone.
- Discarding a refused entry can be backed out of: "Annuler" sits beside
  "Confirmer", and the confirmation disarms itself after eight seconds.
- A refusal decided on the device names the field it is about, so a queued
  form can place it beside the input rather than under the save button.

- The dashboard leads with the cash, words each comparison for its preset
  ("par rapport aux mêmes jours du mois dernier" rather than "à la période
  précédente"), explains "Taux ajusté" with a link to the detail by motorcycle,
  says "hors achats de motos" once under the tiles, labels the days still to
  record, and heads the debts card "Dettes et avances" with a late count per
  section and the advances drawn in a neutral grey.
- Planned stand-downs — maintenance, public holiday, day granted — have their
  own list, "Immobilisations décidées", beside "Pertes subies" on the
  performance screen and leave the dashboard's losses; the six count tiles are
  one card, "Journées de la période", counted in motorcycle-days and ordered as
  a decomposition; the adjusted rate has a tile of its own, toned by whether
  the target was met.
- The profitability screen speaks of paying the launch back rather than of
  "amortissement" — "Lancement remboursé", "Reste à rembourser", "Part du
  lancement récupérée", with a line saying how it is computed; a motorcycle
  that has cost more than it earned says so in a sentence and its rate never
  reads below zero; the pace reads "Résultat moyen : … par semaine depuis la
  mise en service" and the projection "Remboursée dans ~N semaines à ce
  rythme"; on a desk the card figures are written in full.
- "Journées saisies" and "journées exploitables" are the words for recorded and
  operable days on every report, and an empty fleet is told so where a chart or
  a list would otherwise be empty.
- Report skeletons match the pages they stand in for — two tiles to a row on a
  phone, the picker's height — and the profitability screen has one.
- A new motorcycle can name the driver who takes it, and a new driver the
  motorcycle they take: the record and its first assignment are written in one
  transaction, or neither is.
- The fleet card and the archive row show the registration plate after the
  make and model; the page is titled "Flotte", as the navigation names it.
- The motorcycle status "En service" reads "En activité", so it no longer
  shares its name with "dont N en service", which counts by the service dates.
- Settled and cancelled debts are one line each inside two folded histories,
  and the "Soldée" tile is gone: the count is on the history that holds it.
- A debt's own page carries the same state badge as the list, offers a manager
  the repayment and the due-date correction, and links back to the list.
- "Ma position" is the first card of the capital screen for a partner; a
  contribution's transfer reference and purpose are left out of its phone card
  when it has none, and the reference is labelled "Référence du transfert".
- Debts: the page says what it holds ("Dettes fournisseurs et avances aux
  chauffeurs"), a supplier balance asks for its "Fournisseur", a debt reads
  "Contractée le" rather than "Ouverte le", a due date cannot precede the
  contract date in the picker, and a debt due today says so.
- The roster's summary counts active drivers only; the assignment form's
  submit reads "Affecter"; a sale is dated no earlier than the day the
  motorcycle left; a partner with an empty fleet or roster is not told to add
  to it; the plate is optional on the edit form as on the add form.
- The settings open on an index of their cards; the period closing and the
  unlock-code form are folded away until asked for (the closing's preview is
  computed only then), changing one's own role sits under "Change role", the
  reminders card is titled "Reminders", the theme "Same as the device" is
  "System", the accounts card describes itself, the weekly digest offers no
  checkbox to an account with no address, and every temporary password is
  called that.
- The installed application declares its identity and scope, offers a "Today's
  takings" shortcut on a long press, and paints its splash in the light
  palette.
- The documentation no longer says CI cannot run: it runs on every push and
  pull request, and a red check there is a verdict rather than noise.
- Every copy of a list or a version is compared with its one source by a test:
  the production environment's names (`production-env.ts`) against the compose
  guards, the example files and the bootstrap; Node and pnpm (`.node-version`,
  `packageManager`) against mise, `engines` and the Dockerfile.
- CI runs `pnpm check:static` — the half of `pnpm check` that needs no database —
  instead of typing its steps out again, and rehearses the Traefik edge.
- The changelog holds one sentence per change; thirteen decision records that
  were accounts of a piece of work, backlogs or superseded are gone, and `/adr`
  says when a record is owed.
- `SECURITY.md` names the latest tagged release as the supported version.
- The demo replay is a quarter shorter and writes the same books: the committed
  history is held to what the replay needs by a test instead of being checked
  on every run, and the plan's shape is written once, where it is built.

- `pnpm check` is a gate where it was only a report: a catalogue key that
  renders nowhere and carries no recorded reason fails it, the coverage floors
  sit just under what the suites reach, and six more workspaces have one.
- Emptying the operational tables refuses a database whose name does not mark it
  disposable — at the choke point now, not at one caller, so the end-to-end
  suite and a hand-typed `truncate` are held to the same rule.
- `pnpm check:private-data` reads binary files and the telephone shapes this
  application actually stores, not only the international form.
- `pnpm check:image-deps` compares the workspace's `overrides` too, so a
  security pin cannot drift out of the migrate image unnoticed.

### Removed

- Remarks on records, mentions, in-app notices, the inbox and the fleet
  conversation are gone, with their three tables: a correction's reason lives in
  the void reason and the audit trail, and reminders arrive by push and e-mail
  only.

- Code nothing reached: `balancesAsOf`, `listRevenues`, the currency-conversion
  arithmetic and `OPERATING_TIME_ZONE`, the `unrs-resolver` build allowlist
  entry, and the surplus `export` on a dozen module-private symbols.

### Fixed

- A form whose session lapsed while it was open is answered in place — "Session
  expirée, reconnectez-vous." with a link to sign in beside the fields that
  still hold what was typed — instead of being replaced by the sign-in page:
  every action bound to a form now answers the lapse as a state rather than
  redirecting.
- The quick expense and the queued transfer and expense forms place a server
  refusal under the field it names, and the quick expense refuses with a
  sentence instead of holding its submit greyed out.
- A recorded motorcycle card on the day screen puts who recorded it and the
  link to its page on one line, and its documents and correction on the next.
- A motorcycle's three dates stop at today in the picker, and a date the fleet
  has not reached is refused under the field it came from — the fleet's current
  day named — instead of in an alert that named no field.
- Selling a motorcycle is guided from its card: choosing "Vendue" makes the
  day it left the fleet required and offers today, the saved card opens
  straight onto the form for the price under a notice that the capital is
  short of it, and the form for a new motorcycle no longer offers "Vendue".
- "Reste dû" and the other two figures on a debt card are exact amounts,
  never rounded ones; the repayment bar is a progress bar to a screen reader.
- The account field of a repayment says "Encaissé sur" for an advance and
  "Remboursée depuis" for a supplier, where it said "Payée depuis" for both.
- The submit of the anonymisation form stays live and the unticked
  acknowledgement is refused as a field error, by the server; its help names
  the notes among what is erased.
- "Ouvrir" on an attachment is a link that opens the file in a new tab on
  iOS, where a tab opened after the server had answered was refused; removing
  an attachment asks first, and a refusal is said beside it.
- A receipt attached from the expenses list is filed under the expense's own
  day rather than the day it was photographed.
- A record's page and the expenses screen load behind a placeholder shaped
  like themselves, and a voided expense row no longer fades on top of being
  struck through.
- The header badge on a network that leads nowhere keeps the count —
  "Serveur injoignable · 2 saisies en attente" — where "Réseau indisponible."
  dropped what was stuck, and opens onto the list like the pending badge does.
- A form whose entry is kept on the device says "envoi en cours" while the
  device is online and the server answers; "au retour du réseau" is kept for
  when there is no network, or none that leads to the application.
- A refused entry under "Sur cet appareil", and a refused photograph beside
  its record, say why and offer "Réessayer" and "Abandonner" there, instead
  of a bare "Refusée" badge that sent the manager to the header to find out.
- A photograph waiting on the device is called a photo or a PDF, not by its
  MIME type.
- The sync badge announces its state from a live region that no longer wraps
  the panel it opens, so working in the panel is not read out as it changes;
  the panel closes on Escape and on a tap anywhere else.
- A refused sign-in, unlock code, password choice or password reset no longer
  wipes the form: the identifier and the passwords typed stay, and only a
  refused unlock code is emptied, on purpose.
- "Use my password" on the unlock screen is a link to the password form and
  leaves the device trusted; "Forget this device" is the separate, quieter
  control that removes the code from this browser.
- The offline page promises that the day's entry screen still opens only when
  the service worker actually holds a copy of it, and says otherwise when it
  does not; next to "Sign out", a device holding an unlock code is told that
  signing out drops that kept page and keeps the code.
- After too many wrong unlock codes the device lands on the password form with
  a warning that says so, instead of on a code form that no longer works.
- Deactivating an account takes two taps — the second reads "Confirm", with a
  way back beside it and what the act does written under it.
- The sessions and trusted devices in the settings read "Chrome · Android" or
  "Safari · iPhone" rather than a raw User-Agent cut off by the phone's width;
  the whole string stays as the row's tooltip.
- On an iPhone whose browser shows the application as a page, the reminders
  card asks to install it on the home screen instead of declaring notifications
  unsupported, and a blocked permission says where to allow it again.
- The sign-in screen says whom to ask for a temporary password; the account
  name on the unlock screen is its subtitle rather than a hint under the field.
- Changing one's own password says beforehand that every device, this one
  included, is signed out and the unlock code removed; the confirmation on the
  sign-in page agrees.
- The fixed operating terms no longer name a source file: they are changed by
  whoever deployed the application.
- Every password field has a show/hide toggle inside it, announced to screen
  readers.
- Error screens show the failure's reference, faintly, for whoever is asked
  about it; a record that is not there is said inside the application shell
  rather than by a bare page.
- The privacy page's "Back" returns to the screen it was opened from, and to
  the settings or the sign-in page when the history cannot say.
- The install offer no longer throws where the browser refuses storage.
- The offline page keeps its own scripts and styles beside it in the service
  worker's shell, so a start with no network gets a page that works — its
  retry button and its sentence about the day's page — rather than HTML that
  could not come to life.
- A long amount no longer breaks inside its currency on a narrow tile: the
  figure and the currency are two runs a line may only break between, and a
  compact figure carries the exact one as its tooltip.
- The phone's bottom bar says "Synthèse" where "Tableau de bord" was clipped
  to "Tableau de…" on the one tab a partner opens the application on.
- A form whose session lapsed keeps what was typed and says so, with a link to
  sign in, instead of being replaced by the sign-in page; a refusal now brings
  the wrong field, or the alert, into view on a phone.
- A motorcycle with nobody assigned records "no takings, no driver" in one
  tap, and a grounded one leads with "no takings" — the bright full-day button
  no longer sits first on a motorcycle that most likely did not ride.
- Amount fields are text fields with a numeric keypad and show their currency,
  so a laptop's wheel cannot change a focused figure and "6 000" typed as on
  a receipt is accepted.
- Every void control says "Annuler cette écriture" and confirms with
  "Confirmer l'annulation": the bare word beside "Compléter" read as "stop
  editing", and its undo arrow promised a reversibility a reversing entry does
  not have.
- A custom date range that could not be applied is said under the period
  picker instead of silently falling back to the preset; both dates are
  required.
- Stat tiles sit two to a row on a phone, a record card leaves out a fact the
  record does not have, the personal-data export reads as a link, the "figures
  incomplete" warning names motorcycle-days and comes before the figures it
  qualifies, and the day navigator draws a greyed "next day" at the calendar's
  end instead of an empty box.
- "Manque à gagner" is never a negative figure in green: the tile and each
  motorcycle's row show what was missed, or say by how much the target was
  beaten.
- The trend chart says "Aucune recette sur la période" instead of drawing
  three gridlines over nothing; its axis carries figures without the currency,
  said once in the caption, and labels that never wrap; its screen-reader table
  is captioned with the card's title.
- A planned stand-down that still collected something counted as both a
  stand-down and a day worked; every operable day now falls in exactly one of
  worked, lost, stood down or unrecorded, so the four add up to the period.
- A comparison against a base under a tenth of the figure — the week the fleet
  started against the week after — reads as the difference in money rather than
  as "+1 900 %", on the dashboard and in the Monday digest alike.
- Progress bars that were announced as images with no value are hidden from a
  screen reader; the figure they draw is printed beside them.
- Production PostgreSQL preloads `pg_stat_statements`, which only the
  development stack had been doing: the changelog has claimed it since v0.1.0,
  the provisioning script asks for it and logged `unavailable` on every
  deployment, and the library cannot be loaded after start-up — so the one
  cluster holding real books was the one that could not say which query is slow.

- A queued field entry that trips a database CHECK, EXCLUDE or unique the
  writer did not name is refused once and shown to the manager, instead of
  being retried on every flush as if the database were merely busy.
- A browser locked out of its unlock code is told so on every further attempt:
  the spent window used to be cleared, and the next guesses were compared with
  a decoy and answered "incorrect", as if the code could still be tried.
- `backup.env.example` offers `BACKUP_HEALTHCHECK_URL`, which the go-live check
  recommends there.
- `pnpm check` no longer empties the database you develop against: the
  integration suite runs on `TEST_DATABASE_URL`, refuses any database whose name
  does not end in `_test`, and `pnpm db:test:setup` creates that one, migrates it
  and provisions its roles.
- `pnpm typecheck` generates the route types before reading them, so it says the
  same thing on a fresh clone as after a development session and leaves
  `next-env.d.ts` as it is committed.
- `pnpm dev` listens on the loopback: the development server, and the seeded
  database behind it, no longer answer on every local network interface —
  `HOST=0.0.0.0 pnpm dev` opens it to the network on purpose, for a phone.
- The go-live commands work as the runbooks write them: `pnpm prod:bootstrap`,
  `pnpm check:prod` and `pnpm smoke:prod` died on the `--` pnpm passes through,
  before reading a single option, and the first step of a deployment was one of
  them. Both spellings are accepted now, and the runbooks give the shorter one.
- `pnpm --filter @mtm/services vapid`, the command `.env.example` gives for the
  web push keys, prints a pair again instead of failing on an import: `web-push`
  is CommonJS and has no named export. Reminders arrive by push and mail only,
  so a deployment that could not mint those keys was a deployment that could not
  remind anyone; the go-live runbook now says where they come from.

- A queued entry is posted under the account that queued it, never the one
  holding the tab now: an entry still waiting when a phone changes hands used to
  be written under the second person's name.
- A request the proxy refuses because it did not come from the app no longer
  answers in the shape of the application's own verdict, so the device keeps the
  entry — and the photograph, with its upload progress — instead of dropping it.
- The entries a server abandoned part-way through a batch are sent in the same
  drain instead of waiting for the next one.
- A partner can attach a document again: the queue is named for every signed-in
  account, not only a manager's, and a partner's photographs are drained.
- A tap on the day's takings that the on-device queue refuses is shown as a
  refusal with what was typed still there, instead of a card silently returning
  to "not recorded".
- `backup` waits for `migrate`, so the first backup of a go-live night finds the
  role it dumps as instead of failing and arming the dead-man switch.
- The database refuses a void with no reason on debts, motorcycle sales and
  payouts, as it already did on the other four kinds of record, and a motorcycle
  can no longer leave the fleet before the day it was bought.
- The lock-out and day-entry counts read as sentences in both languages, the
  sign-in refusal names the identifier the field actually accepts, and the
  privacy notice states the attachment rule and the session lifetime the code
  really applies.

### Security

- A flood of unlock-code guesses from one place can no longer hold the
  credential limiter full and answer the manager's own sign-in with "busy": the
  unlock path is throttled by address as well as by device, as signing in
  already was.
- `COOKIE_SECURE` may force `Secure` on where TLS ends at a proxy, never off:
  the runner and worker refuse to start with it turned off, where before they
  handed out a session cookie with neither `Secure` nor the `__Host-` prefix
  that stops a sibling host shadowing it.
- Anonymising a driver asks for the password again, like every other act that
  cannot be undone, and the form renders the field it refuses on.
- The application's router at the edge carries a request-body ceiling and an
  in-flight cap, as the object store's already did.
- `/api/push` proves who is calling before it reads the body.
- A build refuses an injected `<style>` block (`style-src-elem 'self'`, while
  React's style attributes still render), and every response carries
  `Cross-Origin-Opener-Policy: same-origin`.
- Signing out everywhere takes the push subscriptions with the sessions and the
  trusted devices, so a phone the owner has just revoked stops receiving the
  evening reminders.
- The Postgres cluster is initialised with data checksums, which can only be
  chosen once, when the cluster is created.
- The migrate image ships neither the seed, the placeholder accounts nor a test
  file.

## [0.1.0] - 2026-09-19

The first tagged state: the ledger, the field screens and their offline queue,
the reports, the closing of the books, remarks and notices, backups with their
restore drill, and a deployment behind a Traefik edge — everything built since
the first commit. Verified locally end to end, because CI could not run: `pnpm
check:full`, `docker/verify-backup-restore.sh` and `docker/verify-edge.sh`.

### Added

- Go-live as one gated path: `pnpm prod:bootstrap` mints production secrets and
  an age identity, `pnpm check:prod` refuses local defaults and http origins,
  `pnpm smoke:prod` probes a live deployment, and `docs/operations/go-live.md`
  is the ordered runbook.
- `bootstrap-manager` opens the first manager on an empty production database
  (migrate image / `pnpm account:bootstrap`), with a temporary password; it
  refuses when any account already exists.
- The app and worker images refuse to start with the local object-store
  credential or a public origin that is not https
  (`MTM_REFUSE_INSECURE_PRODUCTION`, set by the images as
  `MTM_REFUSE_FOREIGN_SECRETS` is; the end-to-end server, which runs the same
  bundle on http://127.0.0.1, is not concerned).
- `.env.example` names `POSTGRES_BACKUP_PASSWORD` and the other production
  compose variables that were only documented in the backup runbook.

- A high-contrast light theme for reading in the sun.
- A new fleet's entry screen opens on a setup checklist for the manager: a
  motorcycle with its service date, a driver, an assignment, the starting cash,
  reminders and installation on this phone.
- A motorcycle is handed to another driver in one step, from its fleet card or
  the drivers screen: the previous rider stops the day before, and a same-day
  handover with the dates the form offers is accepted.
- Fleet cards name the current rider and link to that motorcycle's own
  performance; a driver's phone number is a link that calls it.
- The dashboard says what the chosen period earned — takings, expenses
  (motorcycle purchases left out) and the result — each against the equivalent
  period just before, beside the cash today, and when the last entry reached the
  books.
- The capital screen shows a partner their own position: what they put in, their
  share, what they were paid out, and their share of today's net worth.
- "Last month" joins the period presets.
- The weekly digest adds the week's expenses and result, each figure against the
  week before, when the last entry reached the books, and a link to the week in
  the application (`APP_URL`).
- The expenses screen filters by category or motorcycle from its breakdowns: the
  list, its total, the other breakdown and the CSV export follow the filter, and
  a chip lifts it.
- "Load more" on the cash book and the expenses screen adds the next rows below
  the ones already shown instead of replacing them, with a way back to the
  latest.
- The cash book's figures read as a statement of the period — opening balance,
  money in, money out, closing balance — with today's balance per account set
  apart and labelled; each journal line opens the record it came from.
- The capital screen lists every payout on request, not only the latest twenty.

- Before the books are closed, the closing form shows what it is about to freeze
  for the date picked: the working days in the period still missing takings, the
  cash and maintenance-fund balances on that day, and how many entries typed on
  this phone have not been sent yet.

- A one-tap entry on the day's screen can be undone for five seconds before it
  leaves the device, and focus moves on to the next motorcycle to record.
- Expenses, debts, the cash book and the quick expense list what this device
  still holds for them, so an entry waiting for the network is not typed again.
- A driver's open advance is collected from the day's card of the motorcycle
  they ride.
- The recent days still missing an entry open with no network once the day's
  screen has been loaded.
- The sync badge and the day navigator's buttons are finger-sized.

- Failures reach someone off the host: server errors are reported with their
  digest (`onRequestError`); the worker touches a heartbeat its image checks and
  can ping a dead-man switch (`WORKER_HEALTHCHECK_URL`); backups ping
  `BACKUP_HEALTHCHECK_URL` at start, success and failure; object deletions the
  store keeps refusing fail their job and are counted on `/api/health`
  (`docs/operations/monitoring.md`).
- `pnpm check:full` adds the production build and the end-to-end suite to `pnpm
check`, which now enforces the coverage thresholds and refuses focused tests,
  as does the pre-push hook.
- Lint refuses a server component that hands a function to a client component
  (`mtm/no-functions-to-client-components`, in `scripts/lint-rules/`).

- A sold motorcycle's price is recorded on its fleet card and counts towards its
  recovery and a final result on the profitability screen, never towards the
  operating result.
- Money paid out to a partner is recorded on the capital screen, listed with its
  corrections, shown beside each partner, and counted in the return on capital
  rather than as a loss.
- The capital screen lists every contribution on request, not only the latest
  twenty.

- The day's entry screen opens with no network once it has been loaded on the
  device: a start with no signal lands on it, entries typed there go up when the
  connection returns, and a copy opened on a later day records for that day and
  says so.

- Expenses, performance, capital and debts each offer their own CSV export
  beside the title — expenses and revenues for the period on screen — rather
  than only from the cash book.
- The expenses list shows the period's total, cancelled expenses excluded.
- A screen reader hears "loading" where a report is still being assembled, and
  "online" when the network comes back; neither was announced before.
- `pnpm report:message-keys` lists the catalogue keys nothing renders, and why
  those left unrendered on purpose are, in `pnpm check` and CI.

- The manager can close the books through a day.

- Every photograph and document in the object store is backed up, encrypted,
  beside the nightly database dump; objects erased from the store leave the
  backups after the retention period.
- Backups can be copied off-site to any rclone remote (`backup.env`), without a
  host that lost its disk being able to empty that copy.
- `docker/restore.sh` restores a stack from its backups — local or off-site —
  into an empty database and the bucket, then migrates and re-grants the
  application role.
- The backup container reports unhealthy when no backup has succeeded for 26
  hours.

- The debts screen lists settled and cancelled debts below the open ones, the
  most recent 20 of each with the whole history a link away; cancelled debts and
  repayments show when, by whom and why.
- Driver cards show what each driver still owes on advances.

- A motorcycle at the garage offers "no takings · at the garage" in one tap, and
  every card shows a motorcycle's status when it is not in service.
- Takings can carry a note; "Other" as a shortfall reason requires one.
- An amount at twice the target or more asks for confirmation before it is
  recorded.

- A second worker on the same database waits as a standby instead of sending
  every reminder twice; it takes over when the first one stops.
- A failed reminder, digest or purge is retried with backoff until it is too
  late to matter (the next morning for evening reminders, Thursday for the
  digest), and gives up with an alert rather than silently.
- Deleting a photograph or document queues the object's deletion in the same
  transaction; a storage outage delays the deletion instead of leaving the file
  in the bucket for ever.

- A manager can reset another account's password from Settings.
- Break-glass for a sole manager who is locked out: `pnpm account:reset-password
<account>`, or `docker compose run --rm migrate node reset-password.js
<account>`, issues the same temporary password with the schema owner's
  credentials.

- Partners can read expenses with their receipts, the fleet with its papers, and
  the driver roster (without phone numbers or driver documents), read-only.
- Drivers show the motorcycles they rode and when; an ended assignment's last
  day can be corrected.

- An entry or photograph the server refused shows what it is (kind, amount and
  day) and why, and can be sent again once the cause is put right.
- The sync badge says when waiting entries cannot go up because the session
  lapsed, the account may not record, or another account is now signed in on the
  device — and what to do about it.

- Every journal line, contribution, debt and repayment records who wrote it;
  voiding a transfer or adjustment records who voided it.
- A revenue freezes the daily target it was judged against, so raising a target
  no longer rewrites past performance.
- Revenue exports carry the frozen target; journal exports carry each line's
  author.

- Mistaken cashbook transfers and adjustments can be voided: reversing legs are
  dated today, linked by `reversesId`, and carry the void reason on the note.
- Today's takings can carry photographs (schema and API already allowed
  `revenueId`; the screen now loads and shows them).
- Cashbook CSV extract covers repayments beside journal, revenues, expenses,
  contributions and debts.
- Evening missing-takings and overdue-debt reminders fall back to email when
  push sends nothing and SMTP is configured.
- Partners can export their own personal-data package from Settings.
- Driver advances and every repayment go through the offline sync queue (`debt`
  / `repayment` kinds), the same path as today's takings and a quick expense.
- Full expense entry and cashbook transfers use the same offline queue.
- Debt description and due date can be set on open and corrected later;
  repayment notes are collected and shown.
- Cashbook CSV extract covers contributions and debts beside journal, revenues
  and expenses.
- Performance shows gross rate and days lost; profitability shows operating
  result per motorcycle.
- Evening worker reminder for overdue debts.
- Debts opened in error can be voided when they have no live repayments.

- Manager JSON export of one user's or driver's personal data
  (`/api/privacy/export`).
- Dashboard and performance Suspense islands, route-level loading skeletons,
  expense cursor pagination, client-side photograph compression, and
  `/api/health/live` for process liveness separate from DB readiness.
- Initial data model: fleet, drivers, assignments, daily revenue, expenses,
  capital contributions, debts and an append-only ledger.
- Business rules for splitting a day's takings between cash and the maintenance
  fund, with the gross and adjusted target distinction.
- Per-motorcycle profitability with break-even dating.
- Recording and reviewing any past day, with a list of the working days still
  short of an entry.
- A quick expense from the field screen, through the offline queue.
- Voiding an expense, a contribution or a repayment, and reconciling a real
  discrepancy with a manual adjustment.
- A cash-book statement: opening and closing balances, an account filter and
  paging.
- Unlocking with a short code on a device that has already proved it knows the
  password.
- Opening an account, restoring a deactivated one, editing a motorcycle, and
  changing the two figures a new motorcycle inherits.
- CSV export of the journal, revenue and expenses.
- A period chosen in the URL on every management screen.
- Documents on motorcycles, drivers and contributions, not only expenses.
- An offer to install the application on a phone.
- A design system: role-named colour tokens, one focus treatment, one set of
  form controls, a hand-drawn icon set and a responsive table.
- Every destination is reachable from a phone.
- The day's entry screen leads with what has come in against the day's target,
  and how many motorcycles are still owed.
- A skip link, and a visible focus ring on every control including links.
- `pnpm db:demo` fills a development database with a quarter of plausible
  history, so the screens can be judged as they will be read in use.

### Changed

- A simplification pass, with nothing given up.
- Development, production and the CI service containers are held to the same
  Postgres and RustFS images by a test, rather than by a third compose file the
  other two would extend: the pins stay where they are used.
- `scripts/ci-local.sh` is gone: it wrapped `pnpm check:full` and the restore
  drill, which are the two commands to run and are named wherever it was.
- The tests of the repository's own tooling run from one script, `pnpm
test:tooling`, in `pnpm check` and in CI alike.
- Fifteen symbols that only their own module used are no longer exported, and
  `FieldGroup`, a form component nothing rendered, is gone.
- The way in is a Traefik edge the host runs, and there are two compose files at
  the root instead of four.
- `docker/edge/` is a reference edge for a host that has none, as its own
  compose project: Traefik pinned by tag and digest, `:80` redirecting to
  `:443`, a `letsencrypt` resolver, no dashboard, API or access log, the stack's
  hardening, and a socket proxy so Traefik never holds the Docker socket.
- `docker/verify-edge.sh` replaces `docker/verify-shared-edge.sh`: it reads the
  labels from the one compose file, rehearses them behind the reference edge as
  Compose renders it, needs no `.env`, and also proves the redirect, the slow
  upload, that a forged `X-Forwarded-For` does not reach the application, and
  that the Docker API the edge is given refuses everything but reading
  containers.
- The object store runs RustFS 1.0.0, the first stable release, instead of the
  release candidate it was built on (`1.0.0-rc.5`).
- `pnpm db:demo` replays a nine-month fleet history instead of ninety random
  days: a fleet growing from one motorcycle to six, laid so that it ends just
  before today and every day keeps its weekday.
- `Money` and `LedgerLabel` render on the server.
- The service worker stops re-downloading the build.
- The worker bundle is split: 2.0 MB on the boot path instead of 7.8 MB, with
  Sentry and the message catalogues in chunks a deployment without `SENTRY_DSN`
  never loads.
- One CI job builds all four container images on one builder.
- The integration suite went from 20.1s to 6.0s and `pnpm check` from 31.7s to
  18.6s: fixtures share one pooled owner connection instead of reconnecting per
  test, the suite reuses one worker across files it already ran serially, and it
  hashes at a cheap factor that the digest records and production refuses. 502
  tests became 533 along the way, most of them covering paths that had none: the
  assignment overlap, the credential upgrade, the service worker, and four
  behaviours the worker's catch-up exists for.
- Row timestamps are maintained by the database: `updatedAt` is stamped on any
  real change and left alone by a no-op update, `createdAt` cannot be moved.
- Identifiers are `uuid` rather than `text` — 16 bytes instead of 36, and a
  malformed one is no longer a valid key.
- Every money document refuses `TRUNCATE`, not just the ledger and audit trail.
- Operating-terms audit snapshots record all nine columns rather than four, so a
  report that moved because the peg did can be explained.
- PostgreSQL preloads `pg_stat_statements`; the Prisma schema is kept formatted,
  checked in `pnpm check` and CI.
- Production Docker images are slim multi-stage builds: Next standalone for the
  app, an esbuild-bundled worker (~external Prisma/`pg` only), a dedicated
  migrate target, and a backup image with `age` baked in.
- `@mtm/observability` splits Node and browser Sentry entry points so the Next
  client bundle never pulls `@sentry/node` (and Node builtins) into Turbopack.
- CI reuses the production standalone artifact for e2e (no second Next build),
  caches Playwright browsers, runs format/lint in parallel, and builds Docker
  targets as a matrix.
- Development ports no longer collide with other projects on the same machine:
  the app listens on 3010 (explicitly, so `next dev` stops drifting to the next
  free port), Postgres on 5434, and end-to-end tests serve on 3011 with their
  own `APP_URL`.
- The development stack runs behind a TLS-terminating reverse proxy: the dev
  server accepts `APP_URL`'s host and RustFS allows that origin.
- Money-document facts are immutable after insert (void columns only);
  append-only tables refuse `TRUNCATE` without a fixture GUC;
  repayment/last-manager paths take row locks; pool sessions set lock and
  idle-in-transaction timeouts.
- Report and CSV export windows are capped at 366 days; cashbook balances load
  in one journal scan; outstanding debt is summed in SQL; open debts are listed
  without loading settled history.
- CSV export paginates; worker catch-up uses `scheduler_runs` after downtime.
- Driver/account erasure keeps PII out of audit JSON; accounts gain `erasedAt`.
- Optional observability (`@mtm/observability`) with JSON logs always and Sentry
  only when `SENTRY_DSN` is set; wired into the worker and Next instrumentation.
- Operating terms SSOT: structural facts (time zone, currency, peg, working
  days) always come from the compiled `OPERATION`; only the two motorcycle
  defaults are read from the `operations` row.
- `@mtm/services` composes notification copy through `@mtm/i18n` /
  `intl-messageformat` instead of `next-intl/server`, so the worker no longer
  depends on the Next.js message pipeline.
- Database integrity hardening: ledger source FKs are `ON DELETE RESTRICT`,
  money documents refuse hard deletes and refuse mutation once voided, voids
  require an author and a reason, and master-data changes leave an append-only
  `audit_events` trail.
- Services coverage floor raised to 60% lines; web unit tests no longer use
  `passWithNoTests`.

- Record forms are folded away behind a summary, so a screen opens on what it
  exists to show rather than on a form nobody is filling in.
- Destructive actions look destructive: withdrawing a driver's personal data was
  rendered as the most inviting button in the application, and now asks for an
  acknowledgement first.
- Reports are ordered by what needs a decision: overdue debts first, weakest
  motorcycle first.
- The weekly trend chart carries a scale, and the same figures as a table for a
  screen reader.

### Fixed

- An entry that landed without the screen hearing of it is shown.
- A "takings missing" notice opens the day it is about.
- The inbox shows a remark that was retracted since as retracted, struck through
  as its thread does, rather than repeating it at full strength.
- A reply no longer notifies a closed or erased account, and a reply that also
  mentions the person it answers tells them once, not twice.
- A reply sent against another record than the remark it answers is refused as a
  conflict the phone can hand back, instead of a database error it retried for
  ever.
- Erasing an account leaves nothing of it in the remarks.
- The inbox badge can no longer stay lit with nothing to open.
- The personal-data export of an account carries what remarks added: the remarks
  the person wrote, the ones that mention them, and their inbox.
- The fleet conversation links to the remarks older than the 300 it shows, which
  could not be reached at all.
- A remark posted with a malformed parent id is refused, where it used to be
  recorded at the top of the thread as if it answered nothing.
- Notices no longer grow without bound: one read more than 90 days ago is
  forgotten by the nightly purge, unread ones are kept however old, and the
  inbox has the index its newest-first read needs.
- The foreign keys of remarks and mentions say what the append-only triggers
  allow: an account that wrote or was mentioned in a remark cannot be deleted,
  where SET NULL and CASCADE promised a change to rows nothing may change.
- An erased account and an anonymised driver are named as such wherever a record
  names its author, its partner or its driver: the record pages and their
  titles, the capital screen — whose links to an erased partner's records had no
  text to click — and the cash book's wording.
- The colon after a label on the fleet, drivers and debt pages comes from the
  catalogue (French writes " : ").
- A photograph or document attached in the field is kept on the device before it
  is uploaded.
- On a phone every control on the fleet, drivers and navigation screens is at
  least 44px tall: small buttons, folded corrections, form fields inside cards
  (which came out 40px) and the personal-data export link.
- On a phone the menu button wore the dashboard's icon, so the two looked
  identical side by side; it has its own.
- On Android the attachment control opened the camera and nothing else, so a
  screenshot from the gallery or a supplier's PDF could not be attached.
- The debts screen and the dashboard added what the fleet owes its suppliers to
  what its drivers owe it, as one "outstanding" figure.
- The contributions, payouts, debts, repayments and sales exports from the
  capital and debts screens stopped at the last 366 days while the screens show
  everything since the start.
- Profitability "as of" a past day, and the debts export for a past period,
  counted a record voided later and its replacement together: a takings entry
  corrected in October counted twice in June, a re-recorded sale showed the sum
  of both prices, and a debt half repaid showed as settled.

- A motorcycle whose sale is recorded can no longer be put back in service, or
  its exit or purchase moved after the sale, until the sale is voided; the fleet
  card hid the sale and the capital screen counted the purchase price twice.
- A contribution or a payout names an active partner, never the manager or a
  closed account.
- A motorcycle's purchase, service and exit dates, a driver's joining day and an
  assignment's first day are refused ahead of the fleet's calendar, as every
  other date already was.
- A motorcycle's weekly pace counts both the day it entered service and the day
  reported on: one week on the road read as six sevenths of one, and every pace
  came out a little high.
- A correction made on a day the books were closed through meanwhile posts on
  the first open day instead of being refused.
- Two drivers assigned to one motorcycle over the same days, and a refused
  unlock code, answer with their message everywhere rather than as an
  unexplained failure.

- An entry recorded in the field is kept on the device from the tap, before
  anything is sent.
- A form that needs the network says so when there is none, and keeps what was
  typed, instead of replacing the whole screen with an error.
- The reminders switch says reminders are on only once the server has them, can
  turn them off, and is not offered to partners, who never receive them.
- A refused entry links to the day's screen or the fleet, and a refused day's
  takings show the amount the day already holds.
- A motorcycle added without a service date no longer disappears from the day's
  screen: the date defaults to today, and a day with a fleet but nothing in
  service says so.
- Entries left on a device with no account named on them are never sent under
  whoever is signed in; they are listed to be let go.
- Queued forms' confirmations clear themselves after four seconds; the debt form
  refuses an amount of zero before keeping it.

- After a change of backup key, every object is encrypted again and uploaded
  off-site again; before, same-sized files were skipped and the off-site copy
  stayed readable only with the old key.
- A frozen or vanished worker releases the scheduler lock within a minute,
  rather than after about two hours.
- A log line the worker could not write no longer ends the worker.

- A list's corrections (void, details, documents) rendered their whole form on
  every row, twice over for the table and the phone cards: sixty expenses came
  to 1.5 MB of HTML and 243 forms.

- After a contribution or a cash adjustment was saved, its form re-rendered
  without end while the page stayed open: whatever was typed into it next was
  wiped, and a correction made on the same screen (cancelling that contribution,
  say) was recorded but its button kept spinning until a reload.
- With object storage configured by `STORAGE_ENDPOINT` alone — no
  `STORAGE_PUBLIC_URL`, which the storage settings allow — upload links were
  signed for the endpoint while the page's security policy forbade reaching it,
  so every photograph stayed queued on the device.

- The performance screen over a year and the dashboard computed every week from
  the whole list of takings again; at ten times this fleet they now read in 36
  ms and 13 ms instead of 190 ms and 40 ms.

- Copy that code assembled from pieces is now one message per sentence, so each
  language orders it: optional field labels, "x of y" counts, the month's
  revenue, a partner's share, the weekly pace, journal labels, working days and
  the cash position's accounts.
- The installed app's name and description come from the catalogue in the
  default language, instead of an English description.
- A form refused by a database uniqueness rule no service explained now says it
  conflicts with an existing record, instead of "unexpected error, try again".
- An optional driver on a debt reads "None" rather than a bare dash.

- The database now refuses a ledger line whose kind, sign and source disagree, a
  reversal dated before its original or of another record, a record voided with
  a line left standing, and edits to the foreign transfer behind a contribution.

- A failing backup only logged a line while the fortnight's pruning carried on,
  until no backup was left.
- A readable database dump was written to disk before being encrypted, and could
  be left there when the container was stopped mid-run.
- The worker and migration images installed dependencies without a lockfile, and
  the proxy, database, object store and base images followed moving tags.

- A void made across midnight dated its reversal one day and the void the next.
- The capital screen dropped a motorcycle marked sold from the fleet's value
  before its leaving day.
- An edit of a motorcycle's service dates and takings outside them could both be
  accepted at once.
- The performance screen read the period's takings twice and rendered every day
  of every motorcycle; the day-by-day detail now opens for one motorcycle.
- Exports mark a cancelled row with the day it was cancelled (`voided_on`)
  rather than yes/no as of the export.

- Anonymising a driver left the driver's name on every advance.
- A repayment could be dated before its debt was opened.
- A full collection replayed while the first request was still being written was
  refused as exceeding what was owed.
- Refusals printed amounts as raw minor units and days as `YYYY-MM-DD`.

- Takings kept on the device showed "Recorded", exactly like takings the server
  had.
- A refusal on the day, quick-expense, expense and transfer forms printed the
  catalogue key when its message named a day or a motorcycle; the day entry also
  cleared what had been typed.
- The offline badge hid how many entries were waiting.
- Entries the server would refuse (an amount of zero, say) were queued offline
  and turned away hours later; they are refused on the device with the same
  rules.
- Every page shipped the whole of Zod for one constant, and partners downloaded
  the offline queue they cannot use.

- The weekly digest was one email per language with every recipient's address
  visible to all of them.
- A digest or reminder that no mail server or push service accepted was recorded
  as sent.
- A worker down on Monday lost that week's digest, and a reboot after midnight
  lost the previous evening's reminder.
- Anonymising a driver could remove their documents without anonymising them,
  and an expired upload's file stayed in storage when its deletion failed.
- The overdue-debts reminder loaded every debt ever recorded to find the open
  ones.

- The sign-in throttle's per-address ceiling read the leftmost `X-Forwarded-For`
  entry, which the client writes, so a forged header gave every request a fresh
  window.
- Sign-in and unlock-code throttles could be outrun by firing guesses in
  parallel: every attempt read "under the limit" before the first failure was
  written.

- Editing a motorcycle erased its model.
- A duplicate fleet number was reported as an unexpected error.
- A motorcycle's service dates could be moved so that takings already recorded
  fell outside them; this is refused.
- A driver marked as left, anonymised, or a motorcycle leaving the fleet kept
  its open assignment, so the motorcycle could never be assigned again.
- Ending an assignment accepted an end before its start or ahead of the fleet's
  calendar, and an overlap came back as an unexpected error.

- A 200 from a captive portal or a login page counted as the server accepting an
  entry, which was then neither recorded nor kept on the device.
- Entries queued on a shared phone went up under whoever was signed in, and were
  recorded as theirs — from another tab too, after a sign-in as someone else.
- One queued entry the server could no longer validate, or an unexpected error
  on one, failed the whole batch, and every entry behind it waited indefinitely.
- A refused entry was sent again at every reconnection and shown only as "send
  failed".
- Two drains could run at once and upload a photograph twice, and a connection
  that never answered held the queue indefinitely.
- A reconnection sent at most 200 queued entries.

- The service worker answered page data (`router.refresh()`) from its cache, so
  a second refresh after a write showed the page from before it: a repayment
  accepted, and a balance that had not moved.
- The dashboard's "this week" and "this month" takings were summed from weekly
  buckets of the period on screen: the first days of a month were dropped, and a
  past period showed zero for both.
- Cash book money in and out counted both legs of every transfer and a voided
  entry twice, and ignored the account filter.
- Profitability "as of" a past day moved when a record was voided later.
- A purchase booked as an `ACQUISITION` expense was counted on top of the
  motorcycle's purchase price, and as an operating loss on the capital screen.
- A sold motorcycle kept a payback projection, with a weekly pace that shrank
  every week after it left.
- CSV exports neutralise cells a spreadsheet would run as a formula.
- The debts export left out debts opened before the period but still owed in it,
  and counted repayments made after it.
- A custom period starting after today no longer turns inside out.
- Two replays of one transfer or adjustment racing each other could both land.
- Supplier debts had no mutation id, no replay protection and no future-date
  check.
- Two voids of the same record could both reverse it, and a debt void racing a
  collection could leave a cancelled advance with a live repayment.
- Debts could be deleted, or un-voided after their advance was reversed.
- A replay under a known mutation id with different figures was silently
  answered as a duplicate.
- A revenue's type was trusted from the device: a partial day at the target
  skipped the maintenance fund, a "full day" below it fed the fund.
- Takings before a motorcycle entered service (or after it left) are refused;
  takings on a non-working day count in performance as well as in the cash book.
- A money-in adjustment could not be voided from the cash book, nor a transfer
  while the statement was filtered to its destination account.
- "Not found" errors named the record in English inside a French sentence.
- Expense, contribution, transfer and adjustment forms mint `clientMutationId`
  on the device (server actions still accept a missing one), so a timeout +
  retry cannot open a second money row.
- Repayments mint `clientMutationId` on the device, so a collection that was
  accepted but whose response never arrived cannot be posted twice.
- New expenses can no longer be categorised as a driver advance.
- Opening a driver advance now takes cash out of the box (`LOAN` ledger entry)
  and collecting it brings cash back in.
- Foreign contribution fields use the pegged currency's decimal places (euros
  into a franc ledger), not the operating currency's step.
- Quick expenses can have supplier and description filled in later from the
  expenses screen without voiding the row.
- Contribution purpose is shown on the capital table after it was collected.

- The guard hook refused one applied migration by name and left the ways around
  it open: the migrations directory itself (the argument's trailing slash was
  stripped, the constant kept one, so the two never matched), the `prisma`
  directory above it, the schema seen from inside the package, `git rm`, and
  `sed -i` / `tee` / `>` — which rewrite an applied migration rather than remove
  it.
- The provisioner's `catch` around the optional `dotenv` import swallowed every
  failure, not only the missing module it was written for.

- Two reads took `take: 1` from a set they had not ordered.
- An overlapping assignment was recognised by searching the text PostgreSQL
  prints, which is translated on a localised server.
- The readiness probe made an HTTP request to object storage on every call, for
  a value the response does not carry.
- A replayed revenue landing on a day already recorded violates two unique
  indexes at once, and the recovery only looked for one of them by name.
- Instants are stored as `timestamptz`, not naive `timestamp`. node-pg parses a
  naive timestamp in the _process_ time zone, so a worker started outside UTC
  read every stored instant hours off: session expiry, the sign-in throttle
  window, upload-ticket expiry, `occurredAt` on the audit trail.

- The production worker deletes purged photographs again: it was given the
  host's storage address, unreachable from inside its container.
- Nothing can be recorded ahead of the fleet's own calendar, whatever a device's
  clock says.
- `docker-compose.dev.yml` no longer replaces the production stack's containers:
  each compose file names its own project.
- The container health check can reach the application: Next binds to every
  interface.
- The journal's second column is headed "Movement" rather than "Actions", and a
  manual adjustment's direction field has a label of its own.
- Completeness reads as a warning in proportion to what is missing rather than
  turning red over a single day, and its percentage is formatted for the
  reader's locale.
- A payback projection past three years is reported as "not paying itself back
  at the current pace" rather than as a date eleven years out.
- The day's takings appear once in the recent activity, not once per account
  they landed in.
- The cash book is readable on a phone: amounts no longer sit off the right edge
  of a table that has to be scrolled sideways.
- `pnpm --filter @mtm/database run truncate` loads the workspace's `.env`, so it
  works by hand and not only from the end-to-end fixture.

### Security

- A thread no longer sends every account the sign-in username of every other.
- Opening a notice only ever follows a path of the application: the action
  checks it and the database holds `notices.href` to one.
- Pages run only the scripts the server rendered them with: the
  Content-Security-Policy gives each response a nonce and no longer allows
  inline scripts.
- A sign-in link carrying an unexpected notice (`?notice=constructor`) no longer
  crashes the page.
- A temporary password stops working 72 hours after it is issued; signing in
  with it afterwards says it has expired and the manager resets again.
- Email addresses and usernames are stored in lowercase, so an account opened
  with capitals in its address can sign in by address.
- Opening an account, handing out a temporary password, erasing an account and
  closing the books ask for the manager's password again; once typed, it covers
  the next five minutes on that device.
- Every re-typed password — changing it, setting an unlock code, confirming an
  act above — is throttled like a sign-in ("the current password is incorrect",
  then "too many attempts").
- A state-changing request to the application's API from another site is
  refused, a JSON endpoint accepts only a body sent as JSON, and the session and
  device cookies are `__Host-` cookies (everyone signs in once more).
- An uploaded photograph can no longer become a web page.

- The app and the worker no longer receive the database owner's password, and
  refuse to start if they do.
- Error reports no longer carry an error's message, request data, local
  variables or breadcrumbs, only its class, code, digest and stack.
- Prisma CLI dependencies with published advisories (`deepmerge-ts`, `mysql2`)
  are pinned to fixed versions, in the workspace and the migrate image.

- Secrets are hashed with the asynchronous `scrypt`.
- A stored digest records the parameters it was made with
  (`scrypt$N=65536,r=8,p=1$salt$hash`), and signing in re-stores one made at an
  older factor.
- Hashing happens before a transaction opens, not inside one: a derivation that
  deliberately costs a tenth of a second should not hold a pooled connection.
- Removed the in-process sign-in throttle.
- The application connects as a least-privileged role: rows only, no DDL, no
  `TRUNCATE`, and it owns nothing, so it cannot disable the triggers or drop the
  constraints that keep the ledger honest.
- The audit trail covers attachment removal and credential changes (password,
  unlock code, trusted devices, sessions), recording facts about a credential
  and never the credential, and never a name the erasure it describes removed.
- Attachment list/download URLs share attach ACL (closes partner IDOR on
  photos).
- Push endpoints cannot move between accounts; deactivate clears subscriptions.
- Cookies are Secure in production or when `COOKIE_SECURE=true`.
- Production compose requires `AGE_PUBLIC_KEY` (no plaintext nightly dumps).
- Soft per-address sign-in throttle beside the identity key; minimal health
  body.

[Unreleased]: https://github.com/barakanu/mytaximanager/compare/v0.14.1...HEAD
[0.14.1]: https://github.com/barakanu/mytaximanager/releases/tag/v0.14.1
