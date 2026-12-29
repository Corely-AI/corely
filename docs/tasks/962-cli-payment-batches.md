# 962 · CLI payment batches and external settlement

- [Issue #962](https://github.com/Corely-AI/corely/issues/962), part of [Finance Inbox #944](https://github.com/Corely-AI/corely/issues/944).
- Branch `962-cli-payment-batches` builds on [native reconciliation PR #974](https://github.com/Corely-AI/corely/pull/974) at `dfe6f185d`. Reconciliation includes the [batch preparation PR #969](https://github.com/Corely-AI/corely/pull/969).

The CLI lists and previews existing native batches, prepares drafts from an explicitly reviewed selection, and records evidence of completed external payments. CLI ingress and session opt-in expose only batch list, get, draft preview, draft create, and evidence confirmation. Corely checks the same ownership, workspace, app, and role rules as Backoffice. A response separates accepted items, unresolved items, and stale revisions. Unknown outcomes can be recovered using the same key and original request. Review decisions, internal requests and messages stay in authorized Backoffice actions.

When the [native handoff PR #976](https://github.com/Corely-AI/corely/pull/976) shares the integration base, the CLI reads the approval and delivery status from the owning records. The API response projection keeps reviewer identity, delivery recipients and decision notes private.

## Verification

- 58 CLI tests passed, including legacy expense receipt commands and checks for safe diagnostics, explicit confirmation, mixed currency, and disabled automatic write retries.
- 13 ingress tests passed, including exact method/path forwarding and denial of approval, sending, cancellation, and unrestricted reconciliation paths.
- 11 PostgreSQL integration tests passed across native batch reservations and reconciliation. The new API case stepped through CLI guard checks, workspace scope, simultaneous draft creation, owner confirmation, replay, and stale evidence.
- CLI, API and Backoffice typechecks and the architecture check passed. The full API started against ticket-local PostgreSQL and Redis. The 38 existing migrations applied with no new migration.

See the [CLI guide](../backend/corely-cli.md#finance-payment-batches) for syntax, safe exit codes, deployment order, and rollback. This change alters CLI commands and ingress routing. It does not change the rendered Backoffice interface.

The [sanitized packed CLI transcript](962-packed-cli-transcript.txt) records the package
running over isolated HTTPS and the actual ingress against the Docker API. It covers
explicit access to two workspace configurations, legacy receipt listing, excluded and
eligible items, separate currency totals, draft creation, mixed outcomes, lost-response
recovery, stale revisions, and revoked permissions. The test used ephemeral local
credentials and synthetic records. It did not use live bank, mail or filing services.

The packed receipt upload attempt exposed a pre-existing runtime dependency on cloud
object-storage credentials in the Documents adapter, despite `STORAGE_PROVIDER=local`.
The legacy CLI upload behavior passed its command tests and the eight PostgreSQL receipt
tests passed using the existing fake object store. Packed receipt listing also passed.
The full Docker upload requires a configured Corely object store. The Finance batch
commands did not need object-storage credentials.
