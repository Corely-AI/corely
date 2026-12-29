# #961 CLI document routing

- [Issue #961](https://github.com/Corely-AI/corely/issues/961) · [Epic #944](https://github.com/Corely-AI/corely/issues/944)
- [Document routing prerequisite](https://github.com/Corely-AI/corely/pull/972)
- [Setup, operator commands and rollout](../backend/corely-cli.md#finance-document-routing)

## Local verification

- `pnpm exec tsx --test apps/cli/src/*.test.ts` covered 57 cases, including all seven existing receipt command cases and four finance document cases. Receipt regression cases include unsupported and oversized files, the existing upload key behavior, and the inbox cursor.
- The Docker API and PostgreSQL test exercises an Expenses-only workspace and a workspace with Expenses, Purchasing and People. It uses synthetic request identity with real workspace membership, permissions and app entitlements. It checks cross-workspace access, disabled Purchasing, receipt confirmation, held records, protected claimant selection, the company meal fields, replay, stale submission, and the owner transition to review. The browser route still rejects CLI-only request details. Routing and replay create one company expense and leave the two seed originals intact.
- The native invoice intake integration uses the disposable Docker database and a fake object store. It checks valid synthetic XML and PDF, repeat intake, a single original per bill, and recovery scoped to the uploading workspace.
- The Web ingress suite covers the allowed method and path pairs, browser header stripping and denial of unlisted paths. The change only affects CLI ingress and terminal commands, so visual evidence is the transcript below.
- The packed CLI also used its normal OS credential store, the Backoffice SSO middleware, the real Docker API and PostgreSQL on ports 3961 and 6961. The local HTTPS harness mapped the middleware's registered origins to loopback. A seeded synthetic SSO session was authenticated by the real account endpoint and routing guard. The smoke checked workspace selection, cross-workspace denial, payer confirmation, stale revision, session revocation, and one draft and one original after replay. The temporary OS credential was removed.
- A separate local HTTPS fixture covered supplier multipart transport, retry headers and an intentionally lost upload response. Browser consent, live cloud object storage, email and AI extraction were outside local verification. Package publication and deployment are separate.
- The CLI follow-up exercises a supplier upload that receives HTTP 500 and a submission that receives an unrecognized write response. Both keep one write attempt and print recovery guidance. All 58 CLI tests and all 13 ingress tests passed.

## Packed CLI transcript

Against the real Docker API and database, with a synthetic receipt and a temporary CLI session. IDs and revisions are abbreviated.

```text
$ corely finance documents preview RECEIPT_DRAFT:<receipt-id> --workspace <owning-workspace> --json
exit 0 · UNCLASSIFIED · COMPANY_PAID, UNKNOWN, DISPUTED, MIXED · application/pdf

$ corely finance documents preview RECEIPT_DRAFT:<receipt-id> --workspace <other-workspace> --json
exit 1 · NOT_FOUND

$ corely finance documents route RECEIPT_DRAFT:<receipt-id> --workspace <owning-workspace> --revision <preview-revision> --data - --yes --json
exit 0 · ROUTED · COMPANY_PAID · EXPENSE:<expense-id>

$ corely finance documents route RECEIPT_DRAFT:<receipt-id> --workspace <owning-workspace> --revision <stale-revision> --data - --yes --json
exit 1 · CONFLICT

$ corely finance documents preview RECEIPT_DRAFT:<receipt-id> --workspace <owning-workspace> --json
exit 1 · AUTH_REQUIRED after session revocation
```

The ingress observed one successful routing POST. PostgreSQL contained one draft company expense and one original for the synthetic tenant.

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

$ corely finance documents route RECEIPT_DRAFT:synthetic-receipt --workspace mixed --revision <preview-revision> --data - --yes --json
{"ok":true,"data":{"state":"ROUTED","payer":"COMPANY_PAID","target":{"kind":"EXPENSE","id":"synthetic-expense"}}}
exit 0

$ corely finance documents route RECEIPT_DRAFT:synthetic-receipt --workspace mixed --revision <stale-revision> --data - --yes --json
{"ok":false,"error":{"code":"CONFLICT","message":"The document changed. Preview it again before confirming."}}
exit 1

$ corely finance documents submit RECEIPT_DRAFT:synthetic-receipt --workspace mixed --revision <refreshed-revision> --yes --json
{"ok":true,"data":{"state":"SUBMITTED","payer":"COMPANY_PAID","target":{"kind":"EXPENSE","id":"synthetic-expense"}}}
exit 0
```
