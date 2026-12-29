# #950 Recurring purchase orders and supplier invoice reminders

- Issue [#950](https://github.com/Corely-AI/corely/issues/950), part of [#944](https://github.com/Corely-AI/corely/issues/944).
- Branch `950-recurring-purchase-orders`, based on `development`. No epic prerequisite.
- Purchasing owns the schedule, order, invitation, and submitted bill. Ext storage keeps scoped schedule and period keys. The API outbox delivers versioned jobs. Scheduled orders have an additive workspace and price-tolerance snapshot. Existing tenant-scoped orders retain their data and lookup behavior.
- The normal order approval and explicit first invitation are required. The opt-in reminder follows the original confirmed recipient, successful delivery and private-link expiry. It rechecks current owner access and source state at execution.
- Changes near shared contracts, locale JSON, and Purchasing module wiring should be reconciled with independently delivered epic branches after merge.

The maintained workflow is in [Supplier invoice requests](../backend/supplier-invoice-requests.md).

## Validation

- Local Docker PostgreSQL applied all 39 migrations, including the additive Purchase Order scope migration.
- Focused Vitest suite passed 13 tests, including concurrent generation, two workspace configurations, month-end and DST, stale recipients, replay, and existing supplier invoice request behavior. Email was simulated.
- `pnpm arch:check` passed. The Backoffice production build passed. Rendered Playwright evidence remains a review gate.
