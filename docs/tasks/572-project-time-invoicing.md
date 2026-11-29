# Project time and monthly invoices

## Tracking and outcome

- [Issue #572](https://github.com/Corely-AI/corely/issues/572)
- Branch `572-project-time-invoicing` targets `development`.
- In Invoices, open **Time** and create a project for an existing client with an
  hourly rate and currency. Start the timer from Time or resume the last project
  from the header. Stopping saves an entry that can be corrected before billing.
  Manual entries use a work date, project and duration.
- The selected month previews one client's unbilled time per currency. **Create
  draft invoice** groups the hours by project and opens the existing invoice
  editor. **View source time entries** opens the linked entries.

## Reuse and behavior

Invoices owns this solo billing workflow and reuses Party customer records,
invoice creation, issuance, permissions and activity audit. Project and time
records live in extension storage scoped to the tenant, workspace and user.
A server timer survives a browser reload. Work is assigned to the local date
when the timer started, using the tenant timezone.

Draft creation verifies the reviewed entry versions and reserves those entries
in the same transaction as the invoice draft. The draft's customer, currency,
and line items come from the reserved entries. Canceling an unissued draft
returns its time to the preview for editing. Entries on issued invoices stay
linked if the invoice is later canceled. Use the invoice correction flow for
those invoices.

The draft and issued invoice retain fractional hours. Time-derived charges use
whole seconds and the hourly rate, rounding half cents up. Retrying an unresolved
manual time entry in the same tab after a reload reuses its request identity.
See the
[invoice lifecycle](../backend/invoice-lifecycle.md).

## Verification

- Applied the checked-in migrations to a disposable Docker PostgreSQL database.
- The isolated invoice lifecycle suite passed nine tests. It covers rounded
  fractional issuance with a workspace tax profile, tenant-local work dates,
  timer replay, entry edits, stale previews, concurrent draft claims, rollback,
  and draft cancellation.
- The invoice unit suite passed 74 tests.
- The local Docker API rejected an unauthorized read. An authorized owner set
  up a project, corrected a timed entry to 2h 15m, and issued its monthly draft
  with a quantity of 2.25 hours and a €180 subtotal at €80 per hour.
- The focused Chrome tests passed the timer workflow and manual fractional
  invoice entry. The existing correction and bookmark cases also passed on
  rerun after the initial run timed out.
- The [PR #578 review follow-up](https://github.com/Corely-AI/corely/pull/578)
  passed 74 invoice unit tests, nine PostgreSQL integration tests, and four
  focused Chrome checks. Coverage includes a lost response followed by a reload,
  matching preview and issued amounts at a half-cent tie, fractional stock and
  service lines, and editing draft notes while preserving billed lines.
- Repository-wide Web typechecking, locale checking and architecture checking
  still report issues in unchanged areas. The new time-billing catalog entries
  have matching keys and placeholders for all supported locales.

## UI/UX evidence

Focused Invoice at `/invoices/time`, English, with a synthetic client. The
browser fixture exercises project setup, a timer that survives a reload,
keyboard submission of a time correction, and the draft preview at desktop and
phone widths.

- [Desktop preview at 1280 × 720](../frontend/images/invoice-time/invoice-time-preview-desktop.png)
- [Mobile preview at 390 × 844](../frontend/images/invoice-time/invoice-time-preview-mobile.png)
- [Time draft form at 1280 × 720](../frontend/images/invoice-time/invoice-time-draft-locked-desktop.png)
- [Time draft form at 390 × 844](../frontend/images/invoice-time/invoice-time-draft-locked-mobile.png)

## Impact and remaining work

The feature uses existing extension storage and the existing fractional
invoice quantities field. It introduces no schema migration.
