# 666 Journal posting and period controls

## Tracking and outcome

- [Issue #666](https://github.com/Corely-AI/corely/issues/666) under [epic #663](https://github.com/Corely-AI/corely/issues/663). Uses whole-đồng amounts from #664 and the scoped Vietnamese ledger from #665.
- The branch is `666-journal-posting-controls`, initially stacked on #665 at `70f23516`. The intended PR base is `development` after prerequisite integration. PR publication is pending.
- An authorized pilot accountant can draft, post and reverse journal entries, follow source and reversal links, and close or reopen a period with an audited decision.

## Implementation

- Backoffice uses the existing Accounting commands, chart, VND inputs and workspace permissions. Draft editing, posting and period actions have separate permissions. Accounting verifies the active legal entity on the underlying ledger.
- Journal, sequence, period and opening-balance mutations share a tenant settings row lock and transactional audit writes. Repeated posting and an exact reversal retry return their existing results. Entry numbers are unique per tenant. The additive role migration preserves existing custom grants and explicit denials.
- Reversed originals contribute to their original reporting period. Their linked offset is included on the reversal's posting date. Automated stock costs for a configured pilot chart verify the invoice workspace and legal-entity binding before creating a draft.
- Currency-less legacy cash events for VND ledgers create a pending Accounting review record and audit event without posting to the ledger. The review retains the source register, business date, direction and unclassified amount. A duplicate delivery reuses the pending record. Review records are durable in extension storage under the `accounting` module's `cash-entry-review` scope. The pilot has no Backoffice queue for these legacy sources.
- The tenant journal-number index is built concurrently while global uniqueness still applies. A separate bounded migration retires the original index only after the replacement is valid. In a populated PostgreSQL fixture, a reader held through cutover caused PostgreSQL to cancel the drop at the lock timeout. After the reader released, the retried migration preserved both historical rows and their physical table identity. Separate ledgers could then reuse a number, while one ledger still rejected duplicates.
- During rollout, confirm the new posting and period permissions for custom finance roles. Existing denials and grants remain intact. Once different ledgers have used the same number, recovery must keep tenant-local uniqueness or reconcile those numbers explicitly before reintroducing a global unique index.

## Posting through the API

For a Vietnamese pilot ledger, fetch `GET /accounting/journal-entries/{entryId}` and review the draft. Send its `draftRevision` as `expectedDraftRevision` in the body of `POST /accounting/journal-entries/{entryId}/post`. A missing or stale revision returns `409 Conflict`. Fetch and review the current draft before confirming another attempt. Reuse the idempotency key and payload when retrying the same confirmed request. Legacy ledgers accept posting requests without a revision.

## Verification

| Command or manual check                                                                                       | Result and limits                                                                                                                                                                                                                                                                                              |
| ------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm --filter @corely/data exec prisma generate` and `pnpm --filter @corely/data exec prisma migrate deploy` | Prisma generated successfully and applied all 17 migrations to a fresh isolated local Docker PostgreSQL 16 database.                                                                                                                                                                                           |
| Accounting journal controls, journal money, precision, opening-balance domain and access-guard Vitest files   | 19 tests passed. The PostgreSQL cases cover audit rollback, exactly-once retries, posting concurrent with close, reversal period totals, and exact VND and EUR persistence.                                                                                                                                    |
| `node scripts/check-staged-line-limit.mjs` with an isolated index, `git diff --check`, changed-file Prettier  | Passed.                                                                                                                                                                                                                                                                                                        |
| `pnpm exec tsx $env:TEMP/corely-666-journals-ui.mts`                                                          | Local Backoffice Vite application with intercepted synthetic API responses. The Vietnamese fixture covered draft entry at 2,500,000,001 VND, rejected post in a closed period, stable retry key, original and reversal links, invoice source navigation, close and reopen reasons, and read-only route denial. |

## UI evidence

The fixture used `vi-VN` and `Asia/Ho_Chi_Minh`. Desktop checks used 1440 × 980 and mobile checks used 390 × 844.

A retried draft save reused the same request key after the first response failed. The browser also verified posting retry, reversal, and period changes after the review fixes. Period loading failures have a retry action, and a recoverable journal refetch error keeps already loaded entries visible.

- [VND draft on desktop](666-assets/journal-draft-desktop.png)
- [Draft save retry](666-assets/journal-draft-retry-desktop.png)
- [Linked reversal on desktop](666-assets/journal-reversed-desktop.png)
- [Closed period on desktop](666-assets/period-closed-desktop.png)
- [Read-only draft route on mobile](666-assets/journal-denied-mobile.png)

## Remaining verification

Browser evidence exercises the rendered workflow against synthetic responses. The server-side transaction and scope checks are covered separately by the tests above. The pilot parallel month and company accountant sign-off remain under #663.
