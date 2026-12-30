# #961 CLI document routing

- [Issue #961](https://github.com/Corely-AI/corely/issues/961) · [Epic #944](https://github.com/Corely-AI/corely/issues/944)
- [Document routing prerequisite](https://github.com/Corely-AI/corely/pull/972)
- [Setup, operator commands and rollout](../backend/corely-cli.md#finance-document-routing)

## Local verification

- `pnpm exec tsx --test apps/cli/src/*.test.ts` passed 65 cases, including seven receipt command cases and six finance document cases. Receipt regression cases include unsupported and oversized files, the existing upload key behavior, and the inbox cursor.
- The Docker API and PostgreSQL test exercises an Expenses-only workspace and a workspace with Expenses, Purchasing and People. It checks workspace isolation, Purchasing access, protected claimant selection, meal and currency requirements, expense edits, an authorized reviewer submitting another user's draft, duplicate holds in both orderings, and exact-key replay. The browser route still rejects CLI-only request details. The test counts one expense using its workspace owner key in the legacy `Expense.tenantId` column and checks the originals under their tenant key.
- The native invoice intake integration uses the disposable Docker database and a fake object store. It checks valid synthetic XML and PDF, repeat intake, a single original per bill, and recovery scoped to the uploading workspace.
- The Web ingress suite covers the allowed method and path pairs, browser header stripping and denial of unlisted paths. The change only affects CLI ingress and terminal commands, so visual evidence is the transcript below.
- The packed CLI also used its normal OS credential store, the Backoffice SSO middleware, the real Docker API and PostgreSQL on ports 3961 and 6961. The local HTTPS harness mapped the middleware's registered origins to loopback. A seeded synthetic SSO session used the real account endpoint and routing guard. The smoke checked Inbox list and get, workspace denial, payer confirmation, submission, replay, stale revision and session revocation. The temporary OS credential was removed.
- A separate local HTTPS fixture covered supplier multipart transport, retry headers and an intentionally lost upload response. Browser consent, live cloud object storage, email and AI extraction were outside local verification. Package publication and deployment are separate.
- The CLI follow-up exercises a supplier upload that receives HTTP 500 and a submission that receives an unrecognized write response. Both keep one write attempt and print recovery guidance. All 14 ingress tests passed, including original multipart bytes, tenant and workspace selectors, and the idempotency header.

## Packed CLI transcript

Against the real Docker API and database, with a synthetic receipt and a temporary CLI session. IDs and revisions are abbreviated.

```text
$ corely finance documents preview RECEIPT_DRAFT:<receipt-id> --workspace <owning-workspace> --json
exit 0 · UNCLASSIFIED · COMPANY_PAID, UNKNOWN, DISPUTED, MIXED · application/pdf

$ corely finance documents preview RECEIPT_DRAFT:<receipt-id> --workspace <other-workspace> --json
exit 1 · NOT_FOUND

$ echo '{"payer":"COMPANY_PAID"}' | corely finance documents route RECEIPT_DRAFT:<receipt-id> --workspace <owning-workspace> --revision <preview-revision> --data - --yes --json
exit 0 · ROUTED · COMPANY_PAID · EXPENSE:<expense-id>

$ echo '{"payer":"COMPANY_PAID"}' | corely finance documents route RECEIPT_DRAFT:<receipt-id> --workspace <owning-workspace> --revision <stale-revision> --data - --yes --json
exit 1 · CONFLICT

$ corely finance documents preview RECEIPT_DRAFT:<receipt-id> --workspace <owning-workspace> --json
exit 0 · ROUTED · revision <submit-revision>

$ corely finance documents submit RECEIPT_DRAFT:<receipt-id> --workspace <owning-workspace> --revision <submit-revision> --idempotency-key <submit-key> --yes --json
exit 0 · SUBMITTED · COMPANY_PAID · EXPENSE:<expense-id>

$ corely finance documents submit RECEIPT_DRAFT:<receipt-id> --workspace <owning-workspace> --revision <submit-revision> --idempotency-key <submit-key> --yes --json
exit 0 · SUBMITTED · replay of the same expense

$ corely finance documents preview RECEIPT_DRAFT:<receipt-id> --workspace <owning-workspace> --json
exit 1 · AUTH_REQUIRED after session revocation
```

PostgreSQL contained one submission, one company expense, and one original for the synthetic tenant.

## Separate HTTPS transport fixture

Synthetic inputs and identifiers. The upload key is abbreviated. JSON was emitted as one stdout result per command. The first upload also emitted its recovery key on stderr.

```text
$ corely purchasing bills upload fixture-invoice.xml --workspace mixed --json
{"ok":false,"error":{"code":"UPSTREAM_UNAVAILABLE","message":"Check the upload with corely purchasing bills recover <key>."}}
exit 1

$ corely purchasing bills recover <key> --workspace mixed --json
{"ok":true,"data":{"source":"VENDOR_BILL:synthetic-bill"}}
exit 0

$ corely purchasing bills recover <key> --workspace expenses --json
{"ok":false,"error":{"code":"ACCESS_DENIED","message":"Corely denied access to this account or workspace."}}
exit 1

$ echo '{"payer":"COMPANY_PAID"}' | corely finance documents route RECEIPT_DRAFT:synthetic-receipt --workspace mixed --revision <preview-revision> --data - --yes --json
{"ok":true,"data":{"state":"ROUTED","payer":"COMPANY_PAID","target":{"kind":"EXPENSE","id":"synthetic-expense"}}}
exit 0

$ echo '{"payer":"COMPANY_PAID"}' | corely finance documents route RECEIPT_DRAFT:synthetic-receipt --workspace mixed --revision <stale-revision> --data - --yes --json
{"ok":false,"error":{"code":"CONFLICT","message":"The document changed. Preview it again before confirming."}}
exit 1

$ corely finance documents submit RECEIPT_DRAFT:synthetic-receipt --workspace mixed --revision <refreshed-revision> --yes --json
{"ok":true,"data":{"state":"SUBMITTED","payer":"COMPANY_PAID","target":{"kind":"EXPENSE","id":"synthetic-expense"}}}
exit 0
```
