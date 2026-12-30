# 962 · CLI payment batches and external settlement

- [Issue #962](https://github.com/Corely-AI/corely/issues/962), part of [Finance Inbox #944](https://github.com/Corely-AI/corely/issues/944).
- Branch `962-cli-payment-batches` targets `development` with [native batches #969](https://github.com/Corely-AI/corely/pull/969), [reconciliation #974](https://github.com/Corely-AI/corely/pull/974), [handoff #976](https://github.com/Corely-AI/corely/pull/976), and [native evidence #980](https://github.com/Corely-AI/corely/pull/980).

The CLI lists and previews existing native batches, prepares drafts from an explicitly reviewed selection, and records evidence of completed external payments. CLI ingress and session opt-in expose batch list, get, draft preview, draft create, and evidence confirmation. Corely checks the same ownership, workspace, app, and role rules as Backoffice. A response separates accepted items, unresolved items, and stale revisions. Recover an unknown outcome with the same key and original request.

The CLI reads approval and delivery statuses from the owning records. The API projection keeps reviewer identity, delivery recipients, and decision notes private. Review decisions, internal requests, and sending stay in authorized Backoffice actions. Settlement preview uses the owner's current UTC date as the latest allowed date and checks the current spend status. A stale draft snapshot can still have a current settlement revision for a remaining partial payment.

## Verification

The AppModule ran against Docker PostgreSQL and Redis. All 39 existing migrations applied to the disposable databases. The [sanitized packed CLI transcript](962-packed-cli-transcript.txt) records the package at `d516064c` running over isolated HTTPS and the actual ingress. It covers two workspace configurations, legacy receipt upload and replay through local S3, Inbox, native handoff statuses, mixed currencies, excluded items, separate currency totals, draft creation, mixed outcomes, lost-response recovery, stale revisions, and revoked permissions. Local S3 uses synthetic credentials and fixtures. The emulator does not establish a production bucket policy.

See the [CLI guide](../backend/corely-cli.md#finance-payment-batches) for syntax, safe exit codes, deployment order, and rollback. This change alters CLI commands and ingress routing. The verification includes the terminal interface and native owner authorization.
