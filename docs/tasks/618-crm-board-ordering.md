# 618 — Deal board ordering

## Implementation steps

1. Preserve manual card order in CRM persistence. Use the pipeline transaction lock and explicit
   deal versions for movement and reordering, with transactional replay, audit and outbox.
2. Load stage pages with stable cursors and read exact per-stage counts and currency-specific
   totals from the API. Show probability-weighted amounts separately.
3. Verify keyboard and pointer moves, rollback, stale versions, paging, and responsive board use.

## Verification

- Migration deployed to disposable Docker PostgreSQL. API build and typecheck passed.
- Three PostgreSQL integration scenarios passed, including cursor loading beyond 100 deals,
  exact EUR/USD counts and weighted amounts, replay, stale versions and rollback.
- Chromium exercised keyboard movement, pointer movement, pipeline isolation and mobile stage
  retirement. Desktop and mobile evidence are recorded with this delivery.
- The Web Features package typecheck reports the existing Cash Management and People test errors.

- The review follow-up passed five targeted PostgreSQL tests, including a direct stage move
  placed after the destination's existing cards.
- The English Deals board component was rendered in Chromium with synthetic deals and a failed
  totals response. At 1440 × 900 and 390 × 844, cards and their controls remained available,
  unconfirmed totals were hidden, and **Try again** restored the totals.
  [Desktop](./618-assets/desktop-totals-retry.png) · [Mobile](./618-assets/mobile-totals-retry.png)

## Drag overlay interaction check

The visual drag copy does not register a second sortable node or expose interactive actions.
Canceling clears the active copy. The Chromium pipeline flow passed on the current board branch
with the local integrated Docker API: pickup, Escape, another pickup, acknowledged keyboard move,
pointer movement, adjacent-card order/reload and phone stage retirement. The test waits for the
move announcement before confirming a keyboard drop, matching the existing vertical-order check.
Contracts build passed; earlier backend checks above were not rerun for this UI follow-up.

[Desktop without a stale overlay](./618-assets/desktop-overlay-check.png) ·
[Phone stage retirement](./618-assets/mobile-overlay-retirement.png).
Shared brand controls and theme borders are delivered separately in #647.

## Deployment checks

The board migration backfills existing Deal positions and builds an index on the shared Deal
table. Rehearse it against representative data and measure the write-lock window before rollout.
A densely ranked stage can still need rebalancing under the pipeline lock. Measure that path
using representative stage sizes as well as a move with rank space available.

## Delivery

The temporary prerequisite base is branch 617-crm-multiple-pipelines in PR #635.
Retarget and recheck against development after that prerequisite integrates.
