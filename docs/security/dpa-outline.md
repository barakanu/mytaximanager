# Data processing agreement — outline for counsel

Skeleton for a processor agreement between the **platform operator** and a
**fleet customer**. It is not a signable contract: counsel must turn it into
local-law wording, schedules and signatures. Its GDPR vocabulary is the
maintainer's own starting point; this outline does not determine which law
applies to a deployment.

Product facts that constrain what the contract can honestly promise:
[compliance-posture.md](compliance-posture.md),
[record-of-processing.md](record-of-processing.md),
[SECURITY.md](../../SECURITY.md).

---

## 1. Parties and roles

- **Customer** — controller of personal data in the fleet books (drivers,
  contacts named in records, attachments).
- **Operator** — processor for that fleet content; controller of platform
  account, session, MFA and subscription billing data (see public `/privacy`).

## 2. Subject matter and duration

- Subject: hosting and operation of the multi-tenant cash-ledger SaaS for the
  customer’s fleet(s).
- Duration: from service start until end of contract plus the retention window
  for encrypted backups (`BACKUP_RETENTION_DAYS`, default 14) and any legal hold
  counsel requires.

## 3. Nature and purpose of processing

- Store, retrieve and display ledger and master data the customer enters.
- Authenticate seated users; send transactional notifications they enable.
- Take encrypted backups for continuity.
- Not: sell personal data; run marketing analytics; train unrelated models on
  fleet content.

## 4. Types of personal data and data subjects

As in [record-of-processing.md](record-of-processing.md) activities 2–5 for
fleet content; account data is outside the customer’s controller role unless
counsel merges schedules.

## 5. Customer instructions

- Processing only on documented instructions (the product UI, APIs and this
  agreement).
- Unlawful instruction: operator refuses and notifies (standard Art. 28 clause).

## 6. Confidentiality and personnel

- Operator staff and subprocessors bound to confidentiality.
- Production access limited; MFA on product accounts; host admin MFA is an
  operator duty ([human-actions.md](human-actions.md)).

## 7. Security measures

Incorporate by reference (or annex) the technical measures in
[SECURITY.md](../../SECURITY.md), [asvs-matrix.md](asvs-matrix.md) and
[backups-and-restore.md](backups-and-restore.md): tenant isolation, MFA,
encryption in transit, age-encrypted backups, append-only ledger, input
validation, vulnerability scanning in CI.

Honest gaps to disclose in the annex if the customer asks: database disk
encryption and object-lock are host-owned.

## 8. Subprocessors

- Generic categories: [record-of-processing.md](record-of-processing.md)
  (compute, database, object store, SMTP, edge).
- Operator maintains the named list; mechanism for objection / notice of change
  is for counsel to draft (e.g. 30 days).

## 9. Assistance with data-subject rights

| Right                   | What the product supports                                         | Contract note                                               |
| ----------------------- | ----------------------------------------------------------------- | ----------------------------------------------------------- |
| Access / portability    | JSON package via Settings / manager export (`exportPersonalData`) | Customer may use the UI; operator assists if locked out     |
| Erasure of account PII  | Manager deactivates then erases; not self-service                 | Customer’s manager acts; operator assists under break-glass |
| Driver anonymisation    | Manager path when driver has left                                 | Free-text logbook lines are not rewritten                   |
| Rectification           | Profile and master-data forms                                     | Ledger corrections are void + successor, not silent edit    |
| Restriction / objection | No dedicated product workflow                                     | Procedural / counsel                                        |

## 10. Breach notification

- Operator notifies the customer without undue delay after becoming aware of a
  personal-data breach affecting that customer’s fleet.
- Internal signals and playbooks: [security-events.md](security-events.md),
  [playbooks.md](playbooks.md). Regulatory notification clocks remain counsel’s.

## 11. Return or deletion at end of contract

Product limits (must appear in the signed text so promises match the software):

- The application does **not** hard-delete a fleet or its ledger facts (append-only
  books; fleet row never deleted).
- Account personal-data erasure and driver anonymisation are the in-app tools.
- End-of-contract options for counsel to choose among:
  1. Customer exports CSV books and personal-data JSON while access remains;
  2. Operator runs a host-side procedure (dump delivery, then retention until
     backup window expires) — **not written yet**, and an operator procedure
     outside this repository once it is;
  3. Continued read-only hosting under a wind-down schedule.

Do not promise “button deletes all tenant data including every backup
immediately” — backups age out on `BACKUP_RETENTION_DAYS`.

## 12. Audits

- Customer audit right: scope, notice period and use of third-party reports
  (e.g. sharing [saas-owasp-evaluation.md](saas-owasp-evaluation.md) and CI
  evidence) — counsel drafts.
- No certification is claimed for the software; the operator cites only one it
  holds itself.

## 13. International transfers

- Prefer EU/EEA hosting for EU customers.
- If a subprocessor transfers outside the EEA, counsel attaches SCCs or the
  valid mechanism — not defined in this repository.

## 14. Liability and governing law

Left entirely to counsel and the commercial MSA.
