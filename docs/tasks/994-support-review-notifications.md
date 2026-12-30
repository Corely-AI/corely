# #994 Customer support reviewer notifications

- [#994](https://github.com/Corely-AI/corely/issues/994), part of [#986](https://github.com/Corely-AI/corely/issues/986).
- Branch `994-support-review-notifications` stacks on the tested #991 commit
  `ad6ddd17940a8b8c68c6b9ecad12e8ca8a076ac5`. The intended final target is `development`.
- Workspace reviewer settings, private review status and response clocks feed scoped in-app
  notifications and a daily summary. The existing API background runtime runs the jobs. The
  [reviewer notification guide](../backend/support-email-setup.md#reviewer-notifications) covers
  eligibility, pause, recovery and preview privacy.
- No schema migration, DNS, production scheduler or provider configuration is introduced.

## Verification

The disposable `helpdesk_test_994` PostgreSQL database uses the repository migrations and
representative synthetic support data. Fake-time cases cover the local date, skipped times,
repeated hours, replay and expired access. Browser evidence uses the current Docker Backoffice,
a synthetic workspace, and the isolated API at local loopback endpoints.

- `pnpm exec vitest run --workspace vitest.workspace.ts customer-support-notice-schedule` passed
  three civil-time tests for DST transitions which skip or repeat a local hour.
- `pnpm exec vitest run --workspace vitest.workspace.int.ts support-tickets.int.test.ts` passed
  fourteen tests against Docker PostgreSQL. Cases cover replay, time-zone changes, accurate digest
  counts, private notice bodies, retirement, and a revoked reviewer link. Another case follows an
  actual proposal notice before the reviewer edits and queues exactly one reply with a fake provider.
  The focused suite passed all fourteen cases again on a fresh PostgreSQL 16 database after
  removing a duplicate test import.
- The Docker API rebuilt the contracts, data and API sources, passed its scoped typecheck, and
  returned healthy on the disposable database. `pnpm arch:check` passed.
- `pnpm --dir apps/e2e exec playwright test --config playwright.helpdesk.config.ts customer-support-notices`
  passed against the Docker Backoffice and API. The test saved an actual 08:30 Europe/Berlin
  schedule, escalated a synthetic manual ticket and executed the local outbox tick. It followed
  the resulting urgent link, viewed the live summary, removed the reviewer and verified the link
  was denied. The scoped support event was sent. The generic worker also logged pre-existing
  `identity.user.logged_in` events without handlers. No external provider or scheduler ran.

## Browser evidence

- [Desktop reviewer schedule](994-assets/review-notification-settings-desktop.png), 1440 × 980.
- [Phone summary and ticket links](994-assets/review-notification-summary-phone.png), 390 × 844.
- [Phone denied notice after reviewer removal](994-assets/review-notification-revoked-phone.png), 390 × 844.

Live activation and controlled external delivery still require the [#996 rollout](https://github.com/Corely-AI/corely/issues/996).
