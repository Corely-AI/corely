# #994 Customer support reviewer notifications

- [#994](https://github.com/Corely-AI/corely/issues/994), part of [#986](https://github.com/Corely-AI/corely/issues/986).
- Branch `994-support-review-notifications` was refreshed on `development` at
  `6fa7dbdd41a1170671a60fdcc37980a7bd04b132`, with the #991, #993 and #995 prerequisites integrated.
- Workspace reviewer settings, private review status and response clocks feed scoped in-app
  notifications and a daily summary. The existing API background runtime runs the jobs. The
  [reviewer notification guide](../backend/support-email-setup.md#reviewer-notifications) covers
  eligibility, pause, recovery and preview privacy.
- No schema migration, DNS, production scheduler or provider configuration is introduced.

## Verification

The disposable `helpdesk_test_994_rebase` PostgreSQL database uses all 42 repository migrations
and synthetic support data. The browser suite uses the Docker Backoffice, an isolated API and
the separate `helpdesk_test_994_e2e` database on loopback.

- `pnpm exec vitest run --workspace vitest.workspace.ts customer-support-notice-schedule` passed
  three civil-time tests for DST transitions which skip or repeat a local hour.
- `pnpm exec vitest run --workspace vitest.workspace.int.ts support-tickets.int.test.ts` passed
  twenty tests against Docker PostgreSQL. Cases cover legacy edits and delayed proposal events,
  regeneration, internal notes that leave the review current, and an applied customer follow-up
  that retires it. They cover private previews and exact approval with a fake provider. Fake-time
  cases cover late delivery followed by the next date's summary, time-zone changes, replay and
  rearming a terminal digest through settings. The response suite covers pause, replacing and
  re-adding a reviewer, and preserving other recipients' read state on replay.
- The combined PostgreSQL run also passed three scoped CLI and three receiving-address tests.
  All 42 migrations applied to fresh CLI and routing test databases. The CLI test exercised
  actual scoped transport, grant revocation and latest-message redaction.
- Twenty-two focused tests passed across the timing, outbound adapter, normalization and
  agent redaction suites.
- The Docker API rebuilt the combined #993 and #994 contracts and API, passed its scoped
  typecheck, and returned healthy on the disposable database. The API image is
  `sha256:e4435ec99f4a56e5b7ef43ffa8c4e501ee114374f068693aaf7afba5e664f738`.
  The #995 refresh added operating documentation and the external investigation runner. The
  API, contracts, Backoffice sources and this ticket's browser test match the verified source.
  `pnpm arch:check` passed.
- `pnpm --dir apps/e2e exec playwright test --config playwright.helpdesk.config.ts customer-support-notices`
  passed against the Docker Backoffice and API. The local worker finished the queued response
  alert while notifications were paused. Saving an 08:30 Europe/Berlin schedule re-enabled
  notifications and produced one urgent alert for the existing unanswered ticket. The phone
  followed the alert, displayed the current summary and denied the link after the reviewer was
  removed. No external provider or scheduler ran.

## Browser evidence

- [Desktop reviewer schedule](994-assets/review-notification-settings-desktop.png), 1440 × 980.
- [Phone summary and ticket links](994-assets/review-notification-summary-phone.png), 390 × 844.
- [Phone denied notice after reviewer removal](994-assets/review-notification-revoked-phone.png), 390 × 844.

Live activation and controlled external delivery still require the [#996 rollout](https://github.com/Corely-AI/corely/issues/996).
