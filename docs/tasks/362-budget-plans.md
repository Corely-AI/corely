# 362 Versioned budget plans

[#362](https://github.com/Corely-AI/corely/issues/362) ·
[#297](https://github.com/Corely-AI/corely/issues/297) ·
[#302](https://github.com/Corely-AI/corely/issues/302) ·
[Spending basis and bounded authorization](https://github.com/Corely-AI/corely/pull/744).

`362-budget-plans` targets `development`. Budgets is disabled by default.

## Plan workflow

Enable the Budgets app and grant the appropriate roles access in the workspace.
`budgets.plans.read` exposes the workspace's sensitive plans and version history.
`budgets.plans.manage` allows drafting, and `budgets.plans.publish` allows publication.
Both change roles also need read permission. Team and location labels on allocations
describe the workspace plan's internal breakdown. Access goes through the workspace's
finance roles, with no employee or team-only view in this slice.

Open **Budgets**, choose a calendar month, and enter EUR allocations and the change reason.
Compare current and earlier versions from the period page. Publish a saved draft with its
effective date. An amendment creates a new draft and publication while preserving the original
amount, effective date, actor, and reason. A category uses a single dimension, and each target
can appear only once for that category. Each workspace has one plan per month.

Plans use workspace-scoped extension storage. A month-level lock serializes changes. The
immutable version, period pointer, idempotency record, audit entry, and outbox event commit
together. A retry returns its original version. The editor keeps its original revision and
entered values through a background refresh. If a save detects a newer revision, choose
**Reload latest plan** to replace the form with the newer revision before editing again.
There is no new database schema or Accounting dependency.

## Verification

Focused API tests cover duplicate allocations, publication date rules, exact workspace and
tenant storage scope, denied reads, concurrent changes and replays, and rollback when audit
recording fails. Docker validation uses a disposable PostgreSQL database with the existing
Prisma migrations. The Purchasing projection and variance are tracked in #363 and #364.

Chromium passed the draft, publication, amendment, history, and denied-access journeys
with a synthetic API. The mobile journey checks for horizontal overflow.
[Published plan at 1280 × 720](362-assets/published-desktop.png) and
[amended draft and history at 390 × 844](362-assets/amendment-mobile.png).
The [stale-amendment check at 1280 × 720](362-assets/stale-amendment.png) verifies that a
background refresh preserves local edits and the stale save is rejected until the editor reloads.
