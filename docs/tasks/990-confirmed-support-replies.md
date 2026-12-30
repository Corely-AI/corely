# #990 Confirmed customer support email replies

- [#990](https://github.com/Corely-AI/corely/issues/990) is part of [#986](https://github.com/Corely-AI/corely/issues/986).
- Branch `990-confirmed-support-replies` stacks on the tested #989 commit
  `a3cfb5e0b9ce84a9dce1987e2c119f3db3b8efd4`. The intended final target is `development`.
- The designated reviewer confirms an exact plain-text reply. The approval, outbox event and
  audit entry persist together. Reply state and provider reconciliation stay attached to the
  customer conversation. Customer-specific mail data does not enter the outbox payload.
- The [setup and rollback runbook](../backend/support-email-setup.md#human-confirmed-replies)
  describes the default-off pilot dispatch and live release checks. No change to Zoho, DNS,
  finance mail, or production configuration is required for this ticket's verification.

## Verification

- `pnpm exec vitest run --workspace vitest.workspace.ts support-email-replies` passed three fake
  provider cases for exact content, replay, stale and revoked reviews, pause, acknowledgment loss,
  delivery, and bounce.
- `pnpm exec vitest run --workspace vitest.workspace.int.ts support-tickets.int.test.ts` passed
  twelve cases against isolated Docker PostgreSQL 17 (`helpdesk_test_990`), including competing
  approvals and dispatch claims, workspace access, and follow-up to the outbound Message-ID.
- The Docker API rebuilt the current API, configuration and contract sources over #989's local
  image. Application health passed with dispatch disabled.
- `pnpm arch:check` passed.
