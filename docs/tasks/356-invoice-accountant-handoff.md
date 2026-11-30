# Issue 356 Invoice accountant handoff

## Tracking and outcome

- [#356](https://github.com/Corely-AI/corely/issues/356) under
  [#295](https://github.com/Corely-AI/corely/issues/295).
  [Promotion decision](https://github.com/Corely-AI/corely/issues/295#issuecomment-7259165611).
- Branch `356-invoice-accountant-handoff` targets `development` at `6cc3d2b0a`.
  It reuses the issued German tax snapshot from [#353](https://github.com/Corely-AI/corely/issues/353)
  and the invoice document pipeline. [#355](https://github.com/Corely-AI/corely/issues/355)
  owns settlement and delivery tracking.
- Version 1 is one workspace-scoped ZIP for manual review by a German
  accountant, using an issued domestic EUR invoice PDF and a reconciliation
  manifest. See the [format and reviewer instructions](../backend/invoice-accountant-handoff.md).

## Reuse and decisions

The export reads the Invoices owner and reuses Documents' linked PDF and
storage router. The worker saves a checksum with new renditions. Older intact
files can be exported with their original bytes and an explicit capture-time
checksum. The export creates no document, works independently of Accounting,
and reports unsupported, missing or inconsistent records through the API.

The repository has no currently selected structured customer invoice or import
contract for the scope of this ticket. The official BMF publication on
29 October 2026 distinguishes plain PDF and structured e-invoicing. The review
ZIP keeps existing documents and issuance data together while preserving that
distinction. [BMF guidance](https://www.bundesfinanzministerium.de/Content/DE/FAQ/e-rechnung.html).

## Verification

- The stored-PDF and accountant export Vitest suites passed 9 cases. They
  cover exact archive bytes, stable versions, German standard and small
  business tax, cents reconciliation, canceled originals, legacy checksum
  provenance, corrupt artifacts, and workspace isolation.
- The full Nest HTTP integration in `invoice-accountant-export.int.test.ts`
  passed against a disposable Docker PostgreSQL database with synthetic object
  storage. It verified the ZIP, invalid format, unauthenticated and cross-workspace
  denial, and a changed-object checksum failure. Run it with the standard API
  test environment and a local Docker daemon.
- API TypeScript, changed-source ESLint, Prettier, staged line and whitespace
  checks passed. The broader web-features typecheck reports unchanged Cash
  Management and People fixture errors and unbuilt offline package artifacts.
- The focused Invoice Playwright suite passed both new cases on Chrome,
  including the final rerun on an isolated port. The browser fixture uses a
  synthetic workspace and substitutes the HTTP ZIP and error responses.

## UI/UX evidence

The shared invoice detail at `/invoices/invoice-1` was rendered in the focused
Invoice surface with a synthetic workspace in English. The desktop overflow
action works with the keyboard and downloads the expected filename. The
mobile flow reports a missing PDF and keeps the invoice open.

- [Desktop download at 1280 × 720](../frontend/images/invoice-accountant-export/accountant-download-desktop.png)
- [Mobile missing-PDF feedback at 390 × 844](../frontend/images/invoice-accountant-export/accountant-export-needs-pdf-mobile.png)

## Impact and remaining work

Existing invoice PDF and CSV routes remain available. There is no new database
schema or migration. #353's latest issued-PDF renderer improvements must be
integrated before reviewer acceptance for the combined workflow.
Qualified accountant acceptance of the format and workflow is pending.
