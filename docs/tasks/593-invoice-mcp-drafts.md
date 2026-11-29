# #593 Invoice MCP lookup and saved drafts

## Tracking and outcome

- [Issue #593](https://github.com/Corely-AI/corely/issues/593), part of [#573](https://github.com/Corely-AI/corely/issues/573).
- Branch `593-invoice-mcp-drafts` targets temporary prerequisite branch
  `593-mcp-prerequisites` while #575, #576 and #577 remain open against their delivery bases.
- Browser and remote clients can request an invoice summary or propose a draft write.
  Authorized confirmation saves the draft and returns its protected Backoffice link.

## Reuse and design

The Invoices owner reuses its list and draft commands. Finance proposals follow Corely's
existing pattern of exact server-side input, current permissions, explicit confirmation,
transactional persistence and idempotent replay. Remote consent extends existing Identity
client registrations and revocable workspace grants. Approval records use the extension store.
The [pilot runbook](../backend/finance-mcp-drafts.md) describes configuration and rollback.

## Verification

| Check                                                                 | Observed result                                                                                                                                                                                            |
| --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Invoice owner and existing create/update regressions                  | 16 passed with disposable Docker PostgreSQL.                                                                                                                                                               |
| Finance approval, Identity OAuth and Daily Work transport regressions | 25 passed with disposable Docker PostgreSQL.                                                                                                                                                               |
| Compiled local Docker API                                             | Created and updated a synthetic invoice. Concurrent confirmation returned the same saved record. Changed bodies, sibling workspaces, foreign origins, stale revisions and cancelled approvals were denied. |

The existing invoice fixtures also cover visible status and due dates, unnumbered drafts, mixed
currencies, paid balances, cross-tenant customer denial and rollback.

## UI/UX evidence

The evidence folder records the Backoffice invoice route and draft review with synthetic data.

## Impact

Invoice reads and writes are independently default-off. All test fixtures are synthetic.
The subsequent expense ticket reuses the finance proposal and confirmation service.
