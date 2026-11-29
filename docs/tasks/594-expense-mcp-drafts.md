# Expense lookup and draft approvals in Backoffice MCP

[Issue #594](https://github.com/Corely-AI/corely/issues/594) adds three tools to
the Backoffice browser and approved remote MCP clients. See the
[expense tool contract and pilot controls](../backend/expense-mcp-drafts.md).

## Local verification

- `pnpm --filter '@corely/api...' build` and `pnpm --filter @corely/api typecheck`
  passed. The compiled API started in Docker on the local MCP pilot network
  with disposable PostgreSQL and all five checked-in migrations applied.
- The Expenses, shared approval, OAuth and HTTP transport suites passed 63
  tests across 10 files. The five Expenses owner integration tests passed again
  after the final preview changes. The existing emailed receipt regression
  passed against a separate disposable database.
- The owner tests cover empty, filtered and truncated summaries, mixed
  currencies, archived and emailed-expense visibility, workspace isolation and
  unknown inputs. Draft tests cover audit/outbox, rollback, denied and stale
  targets, one accepted concurrent update, and currency context in the review.
- `pnpm arch:check` reported the same 53 existing findings on the invoice
  prerequisite and this branch.

To rerun against migrated disposable PostgreSQL, set
`EXPENSE_MCP_TEST_DATABASE_URL` to a local `expense_mcp_test_<suffix>` database
and `SSO_TEST_DATABASE_URL` to a separate local `corely_384_<suffix>` database.

```sh
pnpm --dir services/api exec vitest run \
  src/modules/expenses/__tests__/expense-mcp.int.test.ts \
  src/modules/expenses/application/use-cases/__tests__ \
  src/modules/expenses/adapters/tools \
  src/modules/mcp-finance/__tests__/finance-mcp.service.spec.ts \
  src/modules/identity/__tests__/remote-mcp-oauth.int.test.ts \
  src/modules/remote-mcp/__tests__/remote-mcp-http.spec.ts
```

## Remote client and Backoffice HTTP smoke

The combined #593 and #594 API was run behind local HTTPS with synthetic
customers, users and workspaces. The Inspector CLI 2.17.0 and standalone
TypeScript MCP client 2.4.0 authorized against the pinned protocol version
`2026-07-28` using separately registered public clients. The exercised scopes
and static client registration follow the
[remote MCP authorization guide](../backend/remote-mcp-authorization.md).

| Exercise                                       | Observed behavior                                                                                                                                                                                                                                                                 |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Inspector OAuth, discovery and lookup          | Both domains' six finance tools were visible. The expense and invoice summaries matched the authenticated browser endpoint field for field on the same records.                                                                                                                   |
| Propose a write with the TypeScript MCP client | The remote result contained an approval link and expiration. A signed-in Backoffice user saw a pending review. No draft existed before confirmation.                                                                                                                              |
| Confirm a create and update                    | Each domain persisted a saved draft after confirmation. The protected source resolved in the selected workspace and returned the confirmed amount or due date. Backoffice browser tool endpoints also proposed and confirmed creates and edits.                                   |
| Retry confirmation                             | Repeating the request returned the same result with one draft per confirmed create.                                                                                                                                                                                               |
| Check invalid state and access                 | Stale and canceled approvals returned HTTP 409. An expired or rolled-back approval returned 410. A wrong origin or current permission loss returned 403. A different actor received 404 for the approval.                                                                         |
| Check scoped and revoked grants                | A read-only grant discovered only lookup. A task-only grant had no finance tools. Revocation blocked remote calls with 401 and an outstanding confirmation with 403.                                                                                                              |
| Disable or roll back                           | Expense tools disappeared from both surfaces when disabled, and pending proposals could no longer be confirmed. Invoice access on the same grant continued. Browser and remote switches worked independently, and an old expense proposal remained expired after an epoch change. |
| Inspect outcome audit                          | Eight create/update outcomes across four saved drafts had the actor, workspace and record. Shared audit details contained the workspace and transport. Runtime logs contained no fixture tool arguments or bearer credentials.                                                    |

## Rendered Backoffice

Native Chrome 158.0.8127.88 opened the built Backoffice in an English 390 × 844
viewport against the local Docker API. The expense workspace owner used keyboard
opt-in on `/expenses`, created and edited a draft, confirmed both reviews, and
opened the persisted expense. Switching workspaces, leaving the route and
logging out removed the tools. Chrome with WebMCP disabled still opened the
manual expense form. See the [native Chrome screenshots and test notes](./594-assets/README.md).

The [Backoffice browser pilot guide](../frontend/backoffice-webmcp.md) describes
consent and disconnection. The live checks used local test data. Production
rollout is tracked separately.
