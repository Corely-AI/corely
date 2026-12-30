# Expense claims (Corely Expenses)

An expense claim asks the company to pay back money an employee spent. It belongs to the Expenses
domain but is a separate record from a business `Expense` and from a supplier bill:

- An `Expense` is a company cost. Approved expenses feed tax, VAT and filing queries.
- A claim is an employee's request. Submitting or approving one writes no `Expense`, tax, ledger
  or payment record.
- An invoice the company still owes a supplier belongs in Purchasing. Every claim requires the
  employee to confirm that they paid with their own money.

This page describes what is implemented. Delivery evidence is in
[EXP-01](../tasks/342-employee-claim-capture.md),
[EXP-02](../tasks/343-claim-review-routing.md),
[EXP-03](../tasks/344-claim-reimbursement-export.md) and
[EXP-04](../tasks/345-receipt-extraction-duplicates.md).

## Ownership

| Concern                                | Owner                                                                                                                          |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Claim rules, use cases, API            | `services/api/src/modules/expenses` (`domain/claims`, `application/claims`, `/expense-claims`)                                 |
| Original receipt files                 | Documents, through `ExpenseReceiptDocumentsPort` (private storage, restricted document)                                        |
| Employee identity                      | People: `StaffOperationsLookup`; an active profile linked to the account is required                                           |
| Cost allocation                        | Existing dimensions for entity type `expense`, through `DIMENSIONS_READ_PORT`                                                  |
| Reviewer routes and their rules        | Approvals: `ApprovalPolicyService`, with the same rule matching as other approvals                                             |
| Permissions, entitlement, audit, event | Identity catalog, platform entitlements, `AuditPort`, `OutboxPort`                                                             |
| Wire schemas                           | `packages/contracts/src/expenses/expense-claim*.schema.ts`                                                                     |
| Screens                                | `apps/web/src/modules/expense-claims` (`/expenses/claims`, `/new`, `/review`, `/bookkeeping`, `/exports`, `/settings`, `/:id`) |

## Claim lifecycle

- `DRAFT` → `SUBMITTED` when the employee submits.
- `SUBMITTED` → `DRAFT` when the employee takes the claim back before a decision.
- `SUBMITTED` → `APPROVED`, `RETURNED` or `REJECTED` when the assigned reviewer decides.
- `RETURNED` → `SUBMITTED` after a correction. The employee can edit a returned claim like a draft.
- `DRAFT` or `RETURNED` → `WITHDRAWN`.
- `APPROVED` → `RETURNED` when a bookkeeper reopens the claim for correction, with a reason.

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

## Mobile receipt capture

Use **Capture a receipt** in Expenses to record a company-card payment or an automatic debit.
Preview the photo or PDF and upload it to your private receipt draft. Confirm the merchant, date,
currency, amount, category, company payment method and business purpose before submitting.
This creates a business Expense in its existing review flow and does not request reimbursement
or determine tax deductibility during capture. The payer, purpose and meal details stay with the
original receipt behind its existing access rules.

Choose **I paid personally** to open a claim. Take a photo or choose a file, check the preview
and upload it when ready. An interrupted upload can be retried from the same screen. Existing
claim rules for missing receipts, limits and alternate reviewers still apply.

For a customer or team meal, enter participants in the meal details. A customer meal can also
reference a customer if the person has access to the Party directory. Names can always be entered
manually. Workspace administrators can require participants for meal claims and captured company
receipts from **Claim review settings**. The rule applies at submission and defaults to off.
Claim participants are kept in the versioned submission seen by the owner and assigned reviewer.
Expense and claim summary lists and claim exports omit the new meal details.

## Bookkeeping

Approval, payment and export are three separate facts. Only approval is the claim status; the other
two are derived from the recorded payments and export batches every time.

| Fact    | Values                                                                                          |
| ------- | ----------------------------------------------------------------------------------------------- |
| Payment | `OPEN`, `PARTIAL`, `PAID`, `EXCEEDED` (a correction left the claim below what was already paid) |
| Export  | `NOT_EXPORTED`, `EXPORTED`, `CHANGED` (something new waits for the next export)                 |

**Payments.** A bookkeeper records a payment after it was made elsewhere: amount, date, reference
and an optional note. Corely sends no money and checks nothing with a bank.

- Only approved claims accept payments, in the claim currency, up to the open amount. The same
  reference, date and amount cannot be recorded twice.
- A wrong entry is voided with a reason. It stays visible and no longer counts.
- The employee sees the payments of their own claim, but not the export details.
- Nobody records payments for, or reopens, their own claim.

**Corrections.** Reopening returns the claim to the employee. It needs a new submission and a new
approval. Once payments exist, the claim currency cannot change.

**Exports.** `POST /expense-claims/exports` creates a batch with everything that is not exported
yet, for up to 200 claims. A batch has a stable id, a consecutive number in the workspace, and never
changes. Each line is exported once:

| Line                     | When                                                           | Amount   |
| ------------------------ | -------------------------------------------------------------- | -------- |
| `CLAIM`                  | An approved submission is exported for the first time          | Positive |
| `CLAIM_REVERSAL`         | An exported submission was replaced, or the claim was rejected | Negative |
| `REIMBURSEMENT`          | A recorded payment is exported for the first time              | Positive |
| `REIMBURSEMENT_REVERSAL` | An exported payment was voided                                 | Negative |

A reversal names the line and the export it reverses. Adding up all lines of all exports therefore
gives the current totals. A claim under correction waits for its new decision. Its recorded payments are
still exported, because that money was already paid. Totals are kept per
currency and never converted.

`GET /expense-claims/exports/:id/csv` renders the stored batch, so the same export always gives the
same file. Version 1 is UTF-8 with a byte order mark, comma separated, with CRLF line ends and these
columns: `schema_version`, `export_id`, `export_number`, `export_created_at`, `line_number`,
`line_id`, `line_type`, `claim_id`, `submission_number`, `employee`, `expense_date`, `merchant`,
`category`, `purpose`, `amount`, `currency`, `allocation`, `approved_at`, `approved_by`, `paid_on`,
`payment_reference`, `reverses_line_id`, `reverses_export`, `receipt_files`, `receipt_sha256`,
`missing_receipt_reason`. Amounts are signed decimals with a point; text cells are protected against
spreadsheet formulas. The original receipts open from the export page, and `receipt_sha256`
identifies each file.

No accountant has confirmed this format yet, and it contains no account numbers or tax codes. It
needs neither the Accounting nor a Payments app.

## Suggestions

Suggestions never change a claim.

**Reading a receipt.** `POST /expense-claims/:id/receipts/:receiptId/reading` suggests merchant,
date, total with currency, and category from one attached receipt. It is offered only when the
tenant has the AI app (`ai-copilot`) and the provider in `AI_MODEL_PROVIDER` has an API key.

- It runs only when the employee asks for it, on a receipt of their own editable claim. The screen
  says that the file goes to the configured AI service.
- The model gets the file and fixed instructions (`expenses.read_receipt`). It gets no tools, no
  other record, no names or ids, and its answer must fit a fixed schema.
- The model copies printed text. Corely works out the amount with the minor units of the currency.
  It drops a total that is not in the quoted text, a date in the future and anything outside the
  schema. It marks ambiguous values, such as `03/04/2026`, `1.234` or `$`, for checking.
- Each value shows the text it was read from. Uncertain values, and values that would replace an
  entry, start unselected. Chosen values only fill the form; the employee saves them with the
  normal draft update, which applies all the usual checks.
- Text on a receipt cannot approve, pay or change anything. Claims hold no bank details.
- The answer is stored apart from the claim, so one file is sent once for each model and prompt
  version. The audit entry `expenses.claim.receipt-read` is written before the file is sent.
- If AI is off, the provider or the storage fails, or nothing is found, the employee enters the
  details by hand. Claims hold no tax amounts, so none are suggested.

**Possible duplicates.** `GET /expense-claims/:id/duplicates` uses fixed rules, not AI. It lists up
to ten other claims with the reason: `SAME_FILE` (identical receipt) or `SAME_DETAILS` (same amount
and currency, similar merchant, at most one day apart).

- Only claims the caller may open are compared and shown, with the facts they may see. Employees
  see only their own. A reviewer is not told about a similar claim assigned to someone else.
- It is a hint with a link. It never blocks, deletes or judges a claim.
- Different photos of one receipt are not recognised as the same file. Business `Expense` records
  are not compared.

## Access

| Permission                    | Allows                                                                    | Default roles                   |
| ----------------------------- | ------------------------------------------------------------------------- | ------------------------------- |
| `expenses.claims.submit`      | Create, change, submit, take back and withdraw one's own claims           | Staff, accountant, admin, owner |
| `expenses.claims.review`      | Read and decide on the claims assigned to this person                     | Accountant, admin, owner        |
| `expenses.claims.settings`    | Choose reviewers, amounts and limits                                      | Accountant, admin, owner        |
| `expenses.claims.bookkeeping` | Read claims from their first approval on, record payments, reopen, export | Accountant, admin, owner        |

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
`workspace:<workspaceId>:records|commands|settings|exports|readings`). There is no schema change.

- Every write needs an idempotency key and the claim version the caller saw. A retry returns the
  first result; the same key with different content, or an old version, returns `409`.
- Commands of one workspace run one at a time under an advisory lock. The claim, audit entry,
  outbox event and replay record commit together.
- Audit actions are `expenses.claim.created|updated|receipt-added|receipt-removed|submitted|recalled|withdrawn|approved|returned|rejected|reopened|reimbursement-recorded|reimbursement-voided`,
  `expenses.claim-settings.changed` and `expenses.claim-export.created|downloaded`.
  Claim entries contain ids, version and status, not amounts, merchants or
  reasons. The settings entry contains the configured reviewers and amounts.
- Outbox events `expenses.claim.submitted|recalled|withdrawn|approved|returned|rejected|reopened|reimbursement-recorded|reimbursement-voided`
  and `expenses.claim-export.created` are
  acknowledged, but nothing reacts to them yet, so nobody is notified.
- A receipt upload is staged after key validation and registered with the claim update. If the
  update fails or replays an earlier attachment, the service checks registration before removing
  the unused upload.

## Known limits

- Reading receipts has been tested with prepared model answers only. Its accuracy with a real
  provider and real receipts is not known.
- The person who approves a claim may also record its payment if they hold both permissions, as the
  default accountant role does. Use separate roles where duties must be separated.
- The CSV has not been checked with a real accountant or bookkeeping product.
- One reviewer decides each claim. There are no multi-step approvals or reminders.
- The screens are translated into English, German and Vietnamese. Menu labels exist in all ten
  locales; other languages see English claim screens.
- There is no deletion or retention schedule for claims and receipts yet.
- This feature makes no tax, reimbursement-law or record-keeping compliance claim.
