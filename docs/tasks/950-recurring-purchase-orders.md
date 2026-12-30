# #950 Recurring purchase orders and supplier invoice reminders

- Issue [#950](https://github.com/Corely-AI/corely/issues/950), part of [#944](https://github.com/Corely-AI/corely/issues/944).
- Branch `950-recurring-purchase-orders`, based on `development`. [PR #965](https://github.com/Corely-AI/corely/pull/965). No epic prerequisite.
- Purchasing owns the schedule, order, invitation, and submitted bill. Ext storage keeps scoped schedule and period keys. The API outbox delivers versioned jobs. Scheduled orders have an additive workspace and price-tolerance snapshot. Existing tenant-scoped orders retain their data and lookup behavior.
- The normal order approval and explicit first invitation are required. The opt-in reminder follows the original confirmed recipient, successful delivery and private-link expiry. It rechecks current owner access and source state at execution.
- Changes near shared contracts, locale JSON, and Purchasing module wiring should be reconciled with independently delivered epic branches after merge.

The maintained workflow is in [Supplier invoice requests](../backend/supplier-invoice-requests.md).

## Validation

- Local Docker PostgreSQL applied all 39 migrations, including the additive Purchase Order scope migration.
- Nineteen focused tests passed. Recurrence unit tests covered the last representable due date, already queued and paused legacy periods at the boundary, and suppression of a queued reminder after the schedule ended. PostgreSQL tests covered concurrent generation and supplier invitation and reminder restrictions for workspace, recipient and order state. Email was simulated.
- `pnpm arch:check`, the API typecheck and the Backoffice production build passed. Three Edge Playwright scenarios passed against the Docker-hosted production bundle with synthetic API responses. The schedule journey covered error and retry, empty schedules, recipient confirmation, saving a schedule, preserving a blank unit price on a notes-only edit, and using the pause and end schedule controls at 390 px. The purchase-order checks covered write controls with workspace RBAC disabled and read-only access with RBAC enabled.

- [Desktop schedule editor](950-assets/schedule-editor-desktop.png), [phone paused schedule](950-assets/schedule-paused-phone.png) and [phone confirmation to stop remaining reminders](950-assets/schedule-ended-reminders-phone.png).
- [Purchase order list with workspace RBAC disabled](950-assets/order-list-legacy-access.png) and [editable purchase order detail](950-assets/order-detail-legacy-access.png).
