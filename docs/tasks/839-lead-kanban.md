# 839 — Lead Kanban

## Tracking and outcome

- [Pull request #851](https://github.com/Corely-AI/corely/pull/851).
- [Issue #839](https://github.com/Corely-AI/corely/issues/839), under [epic #837](https://github.com/Corely-AI/corely/issues/837).
- The `839-lead-kanban` branch targets `837-crm-lead-kanban`, based on commit `127bac13b` from [outreach PR #836](https://github.com/Corely-AI/corely/pull/836).
- Leads has List and Board modes with URL state. The board groups inquiries by status, keeps closed leads behind a toggle, and accepts pointer, keyboard and menu moves.

## Reuse and plan

The CRM status command validates the expected current status and owns the audit and event writes. The board updates the visible card while the request runs, restores it after a failure, and refreshes the scoped list and lead detail. Provider transitions from #835 appear when the list refreshes. The existing conversion flow owns the Converted state.

## Verification

- `pnpm exec vitest run --project web-features leads-board.spec.tsx use-deal-board.spec.tsx` covers the board, List toggle, status conflict recovery, permissions, refreshed provider statuses and adjacent Deal board behavior.
- `pnpm exec vitest run --workspace vitest.workspace.int.ts mail-delivery.int.test.ts` passed 12 tests against disposable Docker PostgreSQL after configuring a synthetic integration secret. Includes provider acceptance, matched replies and denied cross-tenant lead status updates.
- The API build, Web Features typecheck, Prettier, architecture check and 7 frontend tests passed.
- `pnpm --dir apps/e2e exec playwright test crm-lead-board.spec.ts --project chromium --workers 1`
  passed against local Backoffice and the Nest API with migrated, disposable Docker PostgreSQL and Redis.
  The spec signs in through Backoffice and checks List and Board, closed-lead visibility, pointer
  and keyboard moves persisted across reload, a concurrent status update, returning from lead
  detail and the status menu at phone width.

- The signed-in rerun also verified that keyboard pickup leaves the source highlighted on a
  tall column and that pressing Space again without an arrow leaves the saved status intact.
  It submitted real CSV jobs with **Show closed leads** off and on and checked the saved filter.
- `pnpm exec vitest run --workspace vitest.workspace.int.ts csv-export.int.test.ts` passed all 8
  tests. The new PostgreSQL case checks downloaded CSV contents after paging through 101
  active leads, with Disqualified and Converted excluded or included according to the filter.

## Integration into development

Merged `development` at `cc1c2bef9` into `837-crm-lead-kanban` at `7ae580ecd` without
conflicts. The integrated revision passed the signed-in Backoffice Chromium test, 8 CSV
export integration tests, 7 focused frontend tests, Web Features typecheck, API build
and the architecture check. The signed-in rerun used fresh Docker PostgreSQL and Redis,
and the CSV suite used its own disposable PostgreSQL container. The desktop and phone
screenshots below are from the integration run.

## UI evidence

- [Signed-in Backoffice in English at 1440 × 900](839-assets/lead-board-signed-in-desktop.png)
- [Signed-in Backoffice in English at 390 × 844](839-assets/lead-board-signed-in-phone.png)
- [English desktop at 1440 × 900](839-assets/desktop.png)
- [German phone with status menu at 390 × 844](839-assets/phone-de.png)
- [Vietnamese phone at 390 × 844](839-assets/phone-vi.png)

Chromium rendered the actual board component with synthetic data. Checked pointer drag, keyboard pickup and drop, a touch status change and horizontal scrolling layout. The component fixture uses local state for status mutations.

## Impact

The board consumes the outreach lifecycle introduced by #835. Apply the outreach migration when integrating that PR. This ticket adds no migration. Deploy the API before the web client so it recognizes the board export filter. Existing List links continue to open the list. The board can be reached directly with `/crm/leads?view=board`.
