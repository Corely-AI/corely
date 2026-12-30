# #990 Confirmed customer support email replies

- [#990](https://github.com/Corely-AI/corely/issues/990) is part of [#986](https://github.com/Corely-AI/corely/issues/986).
- Branch `990-confirmed-support-replies` stacks on the tested #989 commit
  `a3cfb5e0b9ce84a9dce1987e2c119f3db3b8efd4`. The PR was refreshed onto
  `development` at `479840824d31aaecb67badeab7ad98cf12c63bad` after #989 integrated.
- The designated reviewer confirms an exact plain-text reply. The approval, outbox event and
  audit entry persist together. Reply state and provider reconciliation stay attached to the
  customer conversation. Customer-specific mail data does not enter the outbox payload.
- The [setup and rollback runbook](../backend/support-email-setup.md#human-confirmed-replies)
  describes the default-off pilot dispatch and live release checks. No change to Zoho, DNS,
  finance mail, or production configuration is required for this ticket's verification.

## Verification

- `pnpm exec vitest run --workspace vitest.workspace.ts support-email-replies` passed four fake
  provider cases for exact content, replay, stale and revoked reviews, pause, acknowledgment loss,
  signed delivery callback reconciliation, and bounce.
- `pnpm exec vitest run --workspace vitest.workspace.int.ts support-tickets.int.test.ts` passed
  twelve cases against isolated Docker PostgreSQL 17 (`helpdesk_test_990`), including competing
  approvals and dispatch claims, workspace access, and follow-up to the outbound Message-ID.
- The Docker API rebuilt the current API, configuration and contract sources over #989's local
  image. Application health passed with dispatch disabled.
- `pnpm arch:check` passed.
- After refreshing onto the integrated intake branch, all 15 isolated
  PostgreSQL cases, six normalization tests and four reply-provider tests passed.
  The reply component and browser spec matched the initially verified source.

## Browser evidence and test boundaries

`SUPPORT_EMAIL_REPLY_E2E=1 pnpm --dir apps/e2e exec playwright test --config playwright.helpdesk.config.ts support-email-reply`
passed two Chromium tests against Docker Backoffice and the authenticated Docker API. The browser
fixture seeded a workspace and an authorized user through the local API. It intercepted the detail
response for that ticket to display a synthetic email conversation, the incoming email conversation
read, and the reply list, confirmation and recovery endpoints. It exercised the actual Backoffice
confirmation dialog, exact request body, keyboard dismissal, uncertain status, recovery control and
narrow layout. Evidence shows only synthetic values.

- [Desktop confirmation](990-assets/reply-confirmation-desktop.png) at 1440 × 900.
- [Phone recovery](990-assets/reply-recovery-phone.png) at 390 × 844.

Separate PostgreSQL tests exercised actual inbound receipts, durable approvals and outbox jobs,
concurrent dispatch claims, and matching a later inbound message to an outbound reference with a
fake mail provider. The browser-to-provider path through a deployed environment, verified sender
and real provider delivery remains under the controlled [#996 rollout](https://github.com/Corely-AI/corely/issues/996).

## CC and recovery follow-up

The live issue added workspace default and per-reply CC. The implementation uses
the existing support email settings and the exact confirmed reply. Legacy inputs
without CC still submit an empty list. The legacy reply list retains its exact
response shape. New clients request the detailed projection with `?details=1`.
Only authorized reviewers receive the detailed recipient list. Provider callbacks
can bind a known submission for a CC-only event while leaving customer delivery
and the response clock pending. Recovery can requeue an aged unclaimed generation,
and expired uncertain attempts support a non-sending, audited follow-up.

The follow-up passed ten reply-provider and six normalization tests, plus 18
PostgreSQL helpdesk and routing tests on the isolated ticket databases. New checks
cover exact audit/dispatch recipients, legacy empty CC, workspace isolation,
recipient-specific outcomes, late callback time, stale recovery and manual follow-up.
An intercepted Resend SDK call verified the exact serialized CC, original To,
return route and idempotency key.

Two Chromium cases passed at desktop and phone sizes on the Docker Backoffice and
authenticated API. The settings flow used the real workspace endpoint and checked
reviewer denial, default storage and unchanged defaults after per-reply overrides.
The reply endpoints were intercepted for exact request and recovery observations.
The final API source was typechecked and built in Docker. The Backoffice image
passed its Docker typecheck and bundle before three lint-required brace edits.
The desktop case removed a default and added a different address. The phone case
cleared all copies and exercised manual follow-up for an uncertain delivery.

- [Desktop workspace settings](990-assets/cc-settings-desktop.png) and
  [phone workspace settings](990-assets/cc-settings-phone.png) show two saved defaults.
- [Desktop confirmation](990-assets/reply-confirmation-desktop.png) shows the exact
  copied addresses and their visibility notice. [Phone confirmation](990-assets/reply-confirmation-phone.png)
  shows the explicit empty CC list.
- [Phone manual follow-up](990-assets/reply-recovery-phone.png) shows the uncertain
  reply and recovery action. [The recorded follow-up](990-assets/reply-uncertainty-phone.png)
  retains uncertainty and keeps the new reply blocked.
