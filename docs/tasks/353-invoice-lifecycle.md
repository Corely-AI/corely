# Issue 353 Invoice lifecycle

## Tracking and outcome

- [Issue #353](https://github.com/Corely-AI/corely/issues/353) under
  [Invoices #295](https://github.com/Corely-AI/corely/issues/295).
  [#298](https://github.com/Corely-AI/corely/issues/298) and
  [#302](https://github.com/Corely-AI/corely/issues/302) are complete.
- Branch `353-invoice-lifecycle` against `development` at `744dc7e05`.
- On 2026-11-28 the maintainer explicitly directed implementation of #353
  after discovery. This delivery reuses native Invoices for the bounded
  lifecycle. [Pilot promotion #334](https://github.com/Corely-AI/corely/issues/334)
  still tracks observed demand and the broader build-versus-integrate decision.

## Reuse and decisions

Invoices owns customer draft, issuance and cancellation. Party and Tax continue
to supply the customer snapshot and configured tax treatment. Subscription
Billing retains its own records. Native Accounting runs stock-cost handling
only when Accounting is configured. It shares the issuance transaction with
Invoices, Inventory and audit.

Issuance retains the existing invoice-number format and unique workspace index.
The invoice revision prevents stale writes, and a database constraint allows
one issued correction per original. Canceling leaves the saved original intact
and records the action in the audit log. The existing invoice detail screen
creates an editable linked draft. Paid and stock-backed originals require a
specialist path. See [supported invoice lifecycle](../backend/invoice-lifecycle.md).

PR review follow-up preserves fractional draft and quote quantities and keeps
whole quantities as an issuance condition. Issuance reads Accounting and
Catalog through its transaction. Stock allocation rejects ambiguous names,
checks expiry during the decrement, and distinguishes automated stock costs
from manual journals that reference the invoice. A recorded stock cost blocks the
correction before saving the draft. Delivery rechecks cancellation before
provider handoff with or without a PDF.

The second review follow-up restores list deletion with a dedicated visibility
flag and preserves existing notes and legacy hidden records. Issuance rejects
unresolved archived product IDs and codes and decrements zero-cost lots. Inventory
records consumption so cancellation and correction also block when there
is no stock-cost journal entry.

## Verification

- The three ticket migrations were applied to a fresh, disposable
  `corely_invoice_test_353_review2` PostgreSQL database. PostgreSQL reported the
  concurrent correction index ready and valid. The isolated suite is
  `pnpm --dir services/api exec vitest run src/modules/invoices/__tests__/invoice-tax-snapshot-usecase.int.test.ts`
  with `INVOICE_TEST_DATABASE_URL` pointing at that database. All eight cases
  passed, including fractional drafts, default payment details, concurrent issue
  and cancellation, and rollback of invoice and stock changes.
- The invoice HTTP suite in `invoices-api.int.test.ts` passed eight cases with
  local PostgreSQL and synthetic mail configuration. Review regressions
  reproduced before their fixes, including an archived code shadowed by an
  active product's name.
- Invoice unit command
  `pnpm --dir services/api exec vitest run src/modules/invoices --exclude '**/*.int.test.ts'`.
  The run included Accounting, Catalog, Inventory, the Tax engine, the German
  pack and rounding tests. It passed 121 cases, including send revision races.
- Focused client command
  `pnpm --dir apps/e2e exec playwright test --config playwright.invoice.config.ts`.
  All 16 browser cases passed with Chrome, including fractional draft creation
  by keyboard and reopening the saved quantity.
  The Invoice web client uses synthetic session and API responses in these checks.
- API typecheck and build, changed-source ESLint and formatting passed.
- The architecture checker reports 53 existing findings compared with 56 on the
  exact base. The web-features package typecheck reports errors in unchanged
  Cash Management and People test files. The web app typecheck reports an
  entitlement key mismatch in unchanged Operational Requests code.

## UI evidence

Focused Invoice detail, synthetic workspace, English, Chrome. The original
stays read-only after cancellation. A keyboard action creates an editable draft
without issuing it. The mobile action returns to the original. The rejected
request keeps the user on the original and displays an error.

- [Canceled invoice with the correction action at 1280 × 720](../frontend/images/invoice-correction/invoice-correction-original-desktop.png)
- [Correction draft with its original link at 390 × 844](../frontend/images/invoice-correction/invoice-correction-draft-mobile.png)
- [Fractional quantity and Save as draft at 1280 × 720](../frontend/images/invoice-correction/invoice-fractional-entry-desktop.png)
- [Fractional quantity guidance at 390 × 844](../frontend/images/invoice-correction/invoice-fractional-entry-mobile.png)

## Impact and remaining work

An active Tax profile and supported treatment are required before issuance.
Drafts retain exact input quantities and round each item's amount to the nearest
cent. Historical issued invoices can be retrieved and finalize retries retain
their existing number.

The migrations add an invoice revision, a fractional draft quantity, a list
visibility flag, and a concurrent unique partial index. Follow the [rollout and rollback procedure](../backend/invoice-lifecycle.md#deploy-and-roll-back)
to fence old API and background writers before applying the migrations.

Pilot demand, specialist approval for broader tax or credited documents and
the accountant handoff remain open. Provider delivery and production rollout
are outside this ticket's verification.

## Follow-up after promotion

The maintainer [approved the remaining invoice scope on 2026-11-29](https://github.com/Corely-AI/corely/issues/295#issuecomment-7259165611).
This follow-up targets `development` at `6cc3d2b0` from branch
`353-complete-invoice-lifecycle`. It builds on [PR #568](https://github.com/Corely-AI/corely/pull/568)
and [PR #578](https://github.com/Corely-AI/corely/pull/578).

For the approved domestic billing slice, continue with native Invoices. It
already owns numbering, corrections, payment references and the issued record.
Party supplies the buyer snapshot, Tax calculates the committed amounts, and
Documents stores the generated PDF. An external billing integration would
require mapping the same lifecycle, identity and document data. The local
implementation uses the existing owners and retains the option to integrate
when pilot evidence supports it. No pilot-demand evidence or specialist review
was supplied with the promotion decision.

The API-hosted PDF worker already used the tax snapshot's totals. Its VAT label
rounded fractional rates to a whole percent and used the first rate for
mixed-rate snapshots. Issuer fields missing from a saved snapshot could come
from the current legal entity. The legacy tax fallback also applied standard
VAT to a small-business profile. The follow-up fixes those paths at render time.
Stored original PDFs retain their existing bytes.

Three focused PDF model regressions reproduced on the base and passed with the
fix. The existing numbering, rounding, optional Accounting, correction,
workspace isolation and rollback suite passed all nine cases against a fresh
Docker PostgreSQL database with all five migrations applied. The focused run
used:

```sh
pnpm --dir services/api exec vitest run \
  src/modules/invoices/__tests__/invoice-tax-snapshot-usecase.int.test.ts \
  src/modules/background/runtime/modules/invoices/infrastructure/pdf/prisma-invoice-pdf-model.adapter.test.ts \
  --maxWorkers 2 --minWorkers 1 --testTimeout 30000
```

Set `INVOICE_TEST_DATABASE_URL` to a disposable migrated
`corely_invoice_test_*` database before running it.

The existing Playwright renderer printed two synthetic A4 invoices. The
rendered pages were inspected with Poppler at 708 × 1,000 pixels. The
[fractional-rate invoice](../frontend/images/invoice-correction/issued-pdf-fractional-vat.png)
shows the exact 7.5% label. The
[mixed-rate invoice](../frontend/images/invoice-correction/issued-pdf-mixed-vat.png)
shows the VAT amount without a single rate. The capture command timed out
during browser shutdown after both PDFs were written.

The existing invoice form now saves its selected service date or range through
the shared create and update contracts. The service period can be edited and
cleared on drafts. Issued invoices preserve the period, and generated PDFs
omit the field for older invoices with no saved dates. The migration
`20261129150000_invoice_service_period` adds two nullable calendar dates with a
database constraint for complete, ordered ranges.

Prisma applied the migration to the disposable PostgreSQL database and generated
the updated client. The 10-case invoice lifecycle suite and eight focused PDF,
create, and update tests passed in a run with one Vitest worker. The new case
checks invalid ranges, saved and cleared draft values, post-issuance rejection,
separate PDF issue and service dates, and per-line VAT totals. The earlier
parallel run hit the existing five-second Prisma transaction timeout in an
inventory case. The stock test passed in the single-worker run.

API typechecking, build, and the workspace dependency guard passed. The compiled
API started in a local Docker runtime image with the updated contracts and
generated Prisma client against the disposable database. `GET /health`
returned `ok: true`.

The [focused Chrome regression](../../apps/e2e/tests/focused-invoice/invoice-service-period.spec.ts)
passed with the existing synthetic session fixture on an isolated Vite port.
It selected the period with the keyboard, verified the invoice date stayed
separate, reopened the saved draft, then cleared and saved the period. The
reviewed English screenshots show the
[desktop keyboard selection](../frontend/images/invoice-correction/invoice-service-period-desktop.png)
at 1280 × 720 and the
[saved period on a phone](../frontend/images/invoice-correction/invoice-service-period-mobile.png)
at 390 × 844.

## PR #587 review follow-up

The legacy PDF renderer uses the linked or workspace legal entity's country
when the saved issuer lacks one. Saved issuer details still come from the
snapshot, and committed tax totals still take precedence. Correction creation
now inherits the original service period when the request omits it. API callers
can supply a revised period or explicitly clear it on the draft. The promotion
criteria identify the maintainer's bounded implementation decision and the
evidence and acceptance requirements that remain open.

- Reproduced both legacy VAT cases and the omitted correction period before
  fixing them. All ten targeted unit cases and ten migrated Docker PostgreSQL
  lifecycle cases passed after the fixes.
- All eight invoice HTTP integration cases passed against disposable Docker
  PostgreSQL. The correction request omits the period, inherits it through the
  normal route, and still returns 404 for a different tenant.
- The three focused Chrome correction and service-period cases passed with
  synthetic API transport. The changes use the existing screens and PDF layout.
- API typecheck, build, and the service dependency check passed.
