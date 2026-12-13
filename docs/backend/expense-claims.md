# Expense claims (Corely Expenses)

An expense claim asks the company to pay back money an employee spent. It belongs to the Expenses
domain but is a separate record from a business `Expense` and from a supplier bill:

- An `Expense` is a company cost. Approved expenses feed tax, VAT and filing queries.
- A claim is an employee's request. Submitting or approving one writes no `Expense`, tax, ledger
  or payment record.
- An invoice the company still owes a supplier belongs in Purchasing. Every claim requires the
  employee to confirm that they paid with their own money.

This page describes what is implemented. Delivery evidence is in
[EXP-01](../tasks/342-employee-claim-capture.md) and
[EXP-02](../tasks/343-claim-review-routing.md).

## Ownership

| Concern                                | Owner                                                                                              |
| -------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Claim rules, use cases, API            | `services/api/src/modules/expenses` (`domain/claims`, `application/claims`, `/expense-claims`)     |
| Original receipt files                 | Documents, through `ExpenseReceiptDocumentsPort` (private storage, restricted document)            |
| Employee identity                      | People: `StaffOperationsLookup`; an active profile linked to the account is required               |
| Cost allocation                        | Existing dimensions for entity type `expense`, through `DIMENSIONS_READ_PORT`                      |
| Reviewer routes and their rules        | Approvals: `ApprovalPolicyService`, with the same rule matching as other approvals                 |
| Permissions, entitlement, audit, event | Identity catalog, platform entitlements, `AuditPort`, `OutboxPort`                                 |
| Wire schemas                           | `packages/contracts/src/expenses/expense-claim*.schema.ts`                                         |
| Screens                                | `apps/web/src/modules/expense-claims` (`/expenses/claims`, `/new`, `/review`, `/settings`, `/:id`) |

## Claim lifecycle

- `DRAFT` → `SUBMITTED` when the employee submits.
- `SUBMITTED` → `DRAFT` when the employee takes the claim back before a decision.
- `SUBMITTED` → `APPROVED`, `RETURNED` or `REJECTED` when the assigned reviewer decides.
- `RETURNED` → `SUBMITTED` after a correction. The employee can edit a returned claim like a draft.
- `DRAFT` or `RETURNED` → `WITHDRAWN`.

`REJECTED` and `WITHDRAWN` are final.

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

## Review

Reviewers are configured at `/expenses/claims/settings` (`GET` and `PUT
/expense-claims/review-settings`):

- The **default reviewer** receives every claim that no amount rule matches.
- An **amount rule** sends claims of at least that amount, in that currency, to another reviewer.
  The highest matching amount wins. Currencies are never converted.
- The **alternate reviewer** receives the claims of a person who would otherwise review their own.
- A **limit** for a currency makes the employee explain any claim above it.

Each route is an approval policy with the reserved key prefix `approval.expense-claim.`; the generic
approval and workflow APIs neither show nor change these policies. Saving the settings keeps the
policies of unchanged routes. Claims already under review stay with the reviewer they were sent to. Saving
settings also routes earlier submitted claims without an assignee when an eligible reviewer is
available. Their submitted facts and receipts are preserved, and any missing-receipt reason still
requires reviewer acknowledgment. New spending limits apply to new submissions.

Submission fails with `EXPENSE_CLAIM_ROUTING_MISSING` and the draft stays saved when no route
matches, when the reviewer no longer has the review permission, or when a claimant who would review
their own claim has no alternate. If a reviewer loses the permission later, the employee sees this
and can take the claim back and submit it again.

Decisions:

- Only the assigned reviewer can decide, with the current claim version. Nobody can decide on their
  own claim, whatever their permissions are.
- Returning or rejecting needs a note. The employee sees the note and the reviewer's name.
- A missing receipt and an amount above the limit are stored as exceptions of the submission with
  the employee's reason. The reviewer must accept each one to approve.
- The history keeps every submission, decision, note and accepted exception.
- Approval records that the claim was accepted. It does not pay anyone, post to a ledger, create an
  `Expense` or say whether the cost is tax deductible.

## Access

| Permission                 | Allows                                                          | Default roles                   |
| -------------------------- | --------------------------------------------------------------- | ------------------------------- |
| `expenses.claims.submit`   | Create, change, submit, take back and withdraw one's own claims | Staff, accountant, admin, owner |
| `expenses.claims.review`   | Read and decide on the claims assigned to this person           | Accountant, admin, owner        |
| `expenses.claims.settings` | Choose reviewers, amounts and limits                            | Accountant, admin, owner        |

Every request checks workspace membership, the permission, and that the Expenses and People apps
are enabled. Commands check again inside their transaction. Reviewers never see drafts, unsubmitted
corrections, withdrawn claims or receipts that were not submitted, other reviewers' claims or their
own claims in the review list. A claim the caller may not see returns `404`.

Employees cannot open the dimension settings API, so `GET /expense-claims/options` returns the
names of the active choices and the limits only.

Existing tenants keep their stored role grants. An administrator must grant the new permissions, or
run the existing role synchronization, before employees see the menu.

## Reliability

Claims use extension storage (`ext.kv`, module `expenses.claims`, scope
`workspace:<workspaceId>:records|commands|settings`). There is no schema change.

- Every write needs an idempotency key and the claim version the caller saw. A retry returns the
  first result; the same key with different content, or an old version, returns `409`.
- Commands of one workspace run one at a time under an advisory lock. The claim, audit entry,
  outbox event and replay record commit together.
- Audit actions are `expenses.claim.created|updated|receipt-added|receipt-removed|submitted|recalled|withdrawn|approved|returned|rejected`
  and `expenses.claim-settings.changed`.
  Claim entries contain ids, version and status, not amounts, merchants or
  reasons. The settings entry contains the configured reviewers and amounts.
- Outbox events `expenses.claim.submitted|recalled|withdrawn|approved|returned|rejected` are
  acknowledged, but nothing reacts to them yet, so nobody is notified.
- A receipt upload is staged after key validation and registered with the claim update. If the
  update fails or replays an earlier attachment, the service checks registration before removing
  the unused upload.

## Known limits

- One reviewer decides each claim. There are no multi-step approvals or reminders.
- The screens are translated into English, German and Vietnamese. Menu labels exist in all ten
  locales; other languages see English claim screens.
- There is no deletion or retention schedule for claims and receipts yet.
- This feature makes no tax, reimbursement-law or record-keeping compliance claim.
