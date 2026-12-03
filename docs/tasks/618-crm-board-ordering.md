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

## Delivery

The temporary prerequisite base is branch 617-crm-multiple-pipelines in PR #635.
Retarget and recheck against development after that prerequisite integrates.
