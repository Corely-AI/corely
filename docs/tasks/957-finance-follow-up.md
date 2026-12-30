# Finance follow-ups

- [Issue #957](https://github.com/Corely-AI/corely/issues/957)
- [Operator and rollout notes](../backend/finance-follow-ups.md)

The Finance Inbox and payment batch detail open the native follow-ups list. Workspace settings control when a tracked item can send its next in-app reminder. The owner still controls submission, settlement, and credit evidence. When an outstanding bill is a confirmed balance top-up, the inbox and batch link to the same credit follow-up.

## Local verification

- The disposable PostgreSQL suites cover active roles in two workspace configurations, authorized HTTP and replay, daylight-saving and quiet hours, current owner revisions, partial payments, queued cancellation, disabled rules, max attempts, and explicit draft confirmation. The Purchasing owner test covers an unbatched top-up with active and reversed payments and matching credit.
- The packaged API test uses signed synthetic sessions and real workspace permissions on Docker. It verifies the owner-derived bill date, administrator-only settings, workspace isolation, HTTP replay, and one persisted delayed outbox job.
- Backoffice uses a finance and workspace response fixture for the desktop and phone browser flows. Provider delivery uses a fake in-app sink. The external option produces neutral draft text for manual review.

## Rendered states

- [Overdue on desktop](./957-assets/due-desktop.png)
- [Snoozed and history on phone](./957-assets/snoozed-phone.png)
- [Resolved on phone](./957-assets/resolved-phone.png)
