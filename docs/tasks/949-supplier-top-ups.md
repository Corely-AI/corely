# #949 Supplier balance top-ups

- Issue [#949](https://github.com/Corely-AI/corely/issues/949), part of [#944](https://github.com/Corely-AI/corely/issues/944).
- Branch `949-supplier-top-ups`, based on `development`. No epic prerequisite.
- Purchasing owns bill purpose, scoped supplier defaults, and credit evidence. Workspace-specific extension storage keeps its versioned commands, reference reservations, and evidence history.
- Direct and policy-based approvals recheck the bill-purpose confirmation after material edits. A workspace manager can define a supplier default. Buyers confirm or override it on a draft.
- External payment stays in the existing Purchasing record. Credit recording, mismatch review, and reversal have independent status and audit history. Existing tenant-scoped legacy bills remain supported without a migration.
- [Supplier invoice workflow](../backend/supplier-invoice-requests.md) covers configuration and evidence entry.

## Validation

- Local Docker PostgreSQL applied the 38 existing migrations. No new migration is needed for the workspace-scoped records.
- Both focused integration scenarios passed, including source-reference recovery after an unpaid void, workspace isolation, duplicate credit replays, partial and cross-currency evidence, and credit reversal.
- Docker-hosted Backoffice Playwright passed with synthetic API responses. The desktop and phone states show [paid but awaiting credit](949-assets/paid-awaiting-credit-desktop.png) and [matched credit](949-assets/matched-credit-phone.png).
- The Backoffice production build and architecture check passed. The full Docker API returned HTTP 200 on health. API and Backoffice typechecks and targeted lint checks passed.
