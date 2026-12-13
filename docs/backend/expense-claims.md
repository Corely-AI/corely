# Expense claims (Corely Expenses)

An expense claim asks the company to pay back money an employee spent. It belongs to the Expenses
domain but is a separate record from a business `Expense` and from a supplier bill:

- An `Expense` is a company cost. Approved expenses feed tax, VAT and filing queries.
- A claim is an employee's request. Submitting or approving one writes no `Expense`, tax, ledger
  or payment record.
- An invoice the company still owes a supplier belongs in Purchasing. Every claim requires the
  employee to confirm that they paid with their own money.

This page describes what is implemented. Delivery evidence is in
[EXP-01](../tasks/342-employee-claim-capture.md).

## Ownership

| Concern                                | Owner                                                                                          |
| -------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Claim rules, use cases, API            | `services/api/src/modules/expenses` (`domain/claims`, `application/claims`, `/expense-claims`) |
| Original receipt files                 | Documents, through `ExpenseReceiptDocumentsPort` (private storage, restricted document)        |
| Employee identity                      | People: `StaffOperationsLookup`; an active profile linked to the account is required           |
| Cost allocation                        | Existing dimensions for entity type `expense`, through `DIMENSIONS_READ_PORT`                  |
| Permissions, entitlement, audit, event | Identity catalog, platform entitlements, `AuditPort`, `OutboxPort`                             |
| Wire schemas                           | `packages/contracts/src/expenses/expense-claim.schema.ts`                                      |
| Screens                                | `apps/web/src/modules/expense-claims` (`/expenses/claims`, `/new`, `/review`, `/:id`)          |

## Claim lifecycle

`DRAFT` → `SUBMITTED` → back to `DRAFT` when the employee takes it back. A draft can be
`WITHDRAWN`, which is final.

- A draft can be saved incomplete. Submission requires merchant, date, amount, category, business
  purpose, the personal-payment confirmation and either a receipt or a reason for its absence.
- The date may be today in the earliest time zone (UTC+14), not later.
- Amounts are positive integers in the minor unit of the currency. VND 250,000 is stored as
  `250000`; EUR 89.50 as `8950`.
- Each submission stores an immutable, numbered copy of the facts, the allocation labels and the
  receipt references. A correction creates the next submission and never edits an earlier one.
- A claim holds up to five PDF, PNG or JPEG originals of at most 3 MB. The file content must match
  its type. The SHA-256 of each original is kept, and one file can be attached to a claim once.
- Removing a receipt detaches it from the draft. Receipts in earlier submissions stay available.

## Access

| Permission               | Allows                                                            | Default roles                   |
| ------------------------ | ----------------------------------------------------------------- | ------------------------------- |
| `expenses.claims.submit` | Create, change, submit, take back and withdraw one's own claims   | Staff, accountant, admin, owner |
| `expenses.claims.review` | Read other people's submitted claims and their submitted receipts | Accountant, admin, owner        |

Every request checks workspace membership, the permission, and that the Expenses and People apps
are enabled. Commands check again inside their transaction. Reviewers never see drafts, unsubmitted
corrections, withdrawn claims or receipts that were not submitted, and their own claims are not in
their review list. A claim the caller may not see returns `404`.

Employees cannot open the dimension settings API, so `GET /expense-claims/options` returns the
names of the active choices only.

Existing tenants keep their stored role grants. An administrator must grant the new permissions, or
run the existing role synchronization, before employees see the menu.

## Reliability

Claims use extension storage (`ext.kv`, module `expenses.claims`, scope
`workspace:<workspaceId>:records|commands`). There is no schema change.

- Every write needs an idempotency key and the claim version the caller saw. A retry returns the
  first result; the same key with different content, or an old version, returns `409`.
- Commands of one workspace run one at a time under an advisory lock. The claim, audit entry,
  outbox event and replay record commit together.
- Audit actions are `expenses.claim.created|updated|receipt-added|receipt-removed|submitted|recalled|withdrawn`.
  Audit and event payloads contain ids, version and status, not amounts, merchants or reasons.
- Outbox events `expenses.claim.submitted|recalled|withdrawn` are acknowledged, but nothing reacts to
  them yet, so nobody is notified.
- A receipt upload is staged after key validation and registered with the claim update. If the
  update fails or replays an earlier attachment, the service checks registration before removing
  the unused upload.

## Known limits

- The screens are translated into English, German and Vietnamese. Menu labels exist in all ten
  locales; other languages see English claim screens.
- There is no deletion or retention schedule for claims and receipts yet.
- This feature makes no tax, reimbursement-law or record-keeping compliance claim.
