# Record of processing activities

Operational Art. 30 register for this SaaS. It describes what the **software**
processes; the platform operator fills the legal identity and named
subprocessors before relying on it in a filing or a customer pack. Its GDPR
vocabulary is the maintainer's own starting point: this register does not
determine which law applies to a deployment.

Public notice: `/privacy`. Posture map: [compliance-posture.md](compliance-posture.md).
Processor outline: [dpa-outline.md](dpa-outline.md).

**Controller / operator identity (written in the console, never committed):**
the seller's name, address and address to write to, under **Details** in the
operator's console — see `apps/web/src/lib/operator-legal.ts` and
[operations.md](../operations.md).

**Roles (multi-tenant SaaS):**

| Processing                                                   | Who decides purposes                                                            | Who hosts         |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------- | ----------------- |
| Accounts, sessions, MFA, platform billing                    | Platform operator (controller)                                                  | Platform operator |
| Fleet books (takings, expenses, debts, drivers, attachments) | Fleet customer (controller of that content); platform processes on their behalf | Platform operator |

---

## Activities

### 1. Account and authentication

| Field                          | Content                                                                                                                                                                                                                |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Purpose                        | Sign-in, MFA, sessions, trusted devices, password reset, seat membership                                                                                                                                               |
| Categories of data             | Name; username and/or email; Argon2id password/PIN digests; passkey/TOTP material; locale; session digests; connection IP and User-Agent; push endpoints                                                               |
| Categories of persons          | Fleet managers, partners, platform operators                                                                                                                                                                           |
| Legal basis (operator to fill) | Typically contract (Art. 6(1)(b)) for the service account; security logging as necessary for that contract / legitimate interests — counsel confirms                                                                   |
| Retention                      | Sessions: `SESSION_LIFETIME_DAYS` (30). Sign-in attempt counters and MFA-pending rows: short-lived (worker purge). Account row while the seat is needed; after erasure, identifiers scrubbed, row kept for attribution |
| Recipients                     | Platform operator staff with break-glass / console access; no third-party IdP                                                                                                                                          |

### 2. Fleet books and master data

| Field                 | Content                                                                                                                                                                                                                                                                 |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Purpose               | Record and report the fleet’s cash ledger and related master data                                                                                                                                                                                                       |
| Categories of data    | Money documents; drivers (name, optional phone, notes; their papers — licence, medical certificate, professional card, other — each with a number, dates, free notes and an attached copy); motorcycles; attachments (images after EXIF strip); free-text logbook lines |
| Categories of persons | Drivers and other persons named in the books; account holders as authors                                                                                                                                                                                                |
| Legal basis           | Customer’s responsibility for their books; platform as processor for that content                                                                                                                                                                                       |
| Retention             | Kept for as long as the operation needs the books; ledger is append-only (void + successor, never hard-delete of facts)                                                                                                                                                 |
| Recipients            | Seated members of that fleet per role; platform operator only under hosting / support procedures                                                                                                                                                                        |

### 3. Billing and subscription

| Field                 | Content                                                                                                                          |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Purpose               | Trials, plans, recorded payments, invoices                                                                                       |
| Categories of data    | Fleet billing status; payment amounts; optional `payerReference`; invoice issuer fields; fleet `billingAddress` / `contactPhone` |
| Categories of persons | Fleet contacts; platform operators who record payments                                                                           |
| Legal basis           | Contract / legal obligation for invoicing — counsel confirms                                                                     |
| Retention             | While the commercial relationship and accounting duties require                                                                  |
| Recipients            | Platform operator; customer sees their own invoices in-product                                                                   |

### 4. Notifications (email and Web Push)

| Field              | Content                                                                                  |
| ------------------ | ---------------------------------------------------------------------------------------- |
| Purpose            | Deliver transactional mail and optional push (e.g. digests)                              |
| Categories of data | Email address; push subscription endpoint; delivery tickets                              |
| Retention          | Delivery rows purged after 35 days (`DELIVERY_RETENTION_DAYS` in notifications delivery) |
| Recipients         | SMTP provider; browser push service (endpoint chosen by the browser)                     |

### 5. Activity trail and security events

| Field              | Content                                                                                          |
| ------------------ | ------------------------------------------------------------------------------------------------ |
| Purpose            | Know who changed or opened what; detect abuse                                                    |
| Categories of data | Actor id, role at the time, action, entity refs, optional IP/User-Agent, scrubbed JSON snapshots |
| Retention          | Kept with the books; erasure clears address and device on the person’s trail rows only           |
| Recipients         | Fleet managers (journal); platform security console (pressure counts)                            |

### 6. Backups

| Field              | Content                                                                                                                                   |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Purpose            | Continuity of the deployment                                                                                                              |
| Categories of data | Full database dump (every fleet) and object copies, encrypted with age                                                                    |
| Retention          | `BACKUP_RETENTION_DAYS` (default 14), with a minimum keep count; see [backups-and-restore.md](backups-and-restore.md)                     |
| Recipients         | Backup role and age recipients held by the operator                                                                                       |
| Notes              | Data erased in the application stays in the dumps and set-aside object copies already made until retention drops them; `/privacy` says so |

### 7. Breached-password check (HIBP)

| Field              | Content                                                                                    |
| ------------------ | ------------------------------------------------------------------------------------------ |
| Purpose            | Refuse passwords already in public breach corpora                                          |
| Categories of data | k-anonymity hash prefix only (not the password, not the account id)                        |
| Recipients         | Have I Been Pwned Passwords range API (`api.pwnedpasswords.com`)                           |
| Notes              | Fail closed if unreachable; see [egress-and-client-errors.md](egress-and-client-errors.md) |

### 8. WhatsApp links (opened by a person)

| Field              | Content                                                                                                                                                                                |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Purpose            | Let a person send through WhatsApp a message the application prepared: a driver's receipt, statement or reminder of what is owed, the day's report, an invitation, how to pay          |
| Categories of data | The prepared text (figures from the books, a first name, a link) and, for a message to a driver, the driver's phone number, carried in a `wa.me` link (`apps/web/src/lib/whatsapp.ts`) |
| Recipients         | WhatsApp, a third-party service, once the person has pressed the button and sent the message from their own device                                                                     |
| Notes              | The server sends nothing to WhatsApp and holds no account there; `/privacy` names these links                                                                                          |

---

## Subprocessors (generic — operator fills names)

Do not commit real vendor contracts or host names into this repository. The
operator maintains the live list beside production secrets.

| Category                          | Typical use                                                                                      | Filled by operator                                                               |
| --------------------------------- | ------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------- |
| Compute / container host          | Runs web, worker, migrate, backup; holds the backup ciphertext (`BACKUP_DIR`)                    | Name, region, DPA ref                                                            |
| Managed or self-hosted PostgreSQL | Primary store                                                                                    | Name, region, DPA ref                                                            |
| Object store                      | Attachments (photographs, documents)                                                             | Name, region, DPA ref                                                            |
| Off-site backup remote (optional) | Copy of the backup ciphertext (`BACKUP_REMOTE`)                                                  | Name, region, DPA ref                                                            |
| SMTP relay                        | Transactional mail                                                                               | Name, region, DPA ref                                                            |
| HIBP                              | Password range API                                                                               | Public service; no account data sent                                             |
| Edge / reverse proxy              | TLS termination                                                                                  | Name, region (often same host)                                                   |
| Browser push services             | Delivery of Web Push notifications; the endpoint is chosen by each browser and run by its vendor | Not chosen by the operator; receives the endpoint and the encrypted notification |
| WhatsApp                          | Links a person opens to send a prepared message (activity 8)                                     | Opened from the person's own device; the server sends nothing                    |

**Transfers:** hosting is expected in the EU/EEA for customers who care about
non-EU disclosure regimes. The application is region-agnostic; the operator
chooses the region and records it here when filing.

---

## Technical and organisational measures (summary)

Full narrative: [SECURITY.md](../../SECURITY.md). Matrices:
[asvs-matrix.md](asvs-matrix.md), [saas-owasp-evaluation.md](saas-owasp-evaluation.md).
Internal rules: [internal-security-policy.md](internal-security-policy.md).

Highlights: fleet RLS; mandatory MFA; Argon2id; age backups; Zod at every
write boundary; append-only ledger triggers; PII scrub on observability and
erasure paths; CI SCA/SAST.
