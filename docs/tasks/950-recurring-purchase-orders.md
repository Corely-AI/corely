# #950 Recurring purchase orders and supplier invoice reminders

- Issue [#950](https://github.com/Corely-AI/corely/issues/950), part of [#944](https://github.com/Corely-AI/corely/issues/944).
- Branch `950-recurring-purchase-orders`, based on `development`. [PR #965](https://github.com/Corely-AI/corely/pull/965). No epic prerequisite.
- Purchasing owns the schedule, order, invitation, and submitted bill. Ext storage keeps scoped schedule and period keys. The API outbox delivers versioned jobs. Scheduled orders have an additive workspace and price-tolerance snapshot. Existing tenant-scoped orders retain their data and lookup behavior.
- The normal order approval and explicit first invitation are required. The opt-in reminder follows the original confirmed recipient, successful delivery and private-link expiry. It rechecks current owner access and source state at execution.
- Changes near shared contracts, locale JSON, and Purchasing module wiring should be reconciled with independently delivered epic branches after merge.

The maintained workflow is in [Supplier invoice requests](../backend/supplier-invoice-requests.md).

## Validation

- Local Docker PostgreSQL applied all 39 migrations, including the additive Purchase Order scope migration.
- Focused Vitest suite passed 17 tests, including concurrent generation, two workspace configurations, cadence edits, civil date bounds, stale recipients, expired invitation events, reminder replay and the final-period stop control. Email was simulated.
- `pnpm arch:check`, the API typecheck and the Backoffice production build passed. Playwright passed against the Docker-hosted production bundle with synthetic API responses. The journey covered error and retry, empty schedules, recipient confirmation, saving a schedule, preserving a blank unit price on a notes-only edit, and pausing and stopping reminders at 390 px.

- [Desktop schedule editor](950-assets/schedule-editor-desktop.png), [phone paused schedule](950-assets/schedule-paused-phone.png) and [phone confirmation to stop remaining reminders](950-assets/schedule-ended-reminders-phone.png).
