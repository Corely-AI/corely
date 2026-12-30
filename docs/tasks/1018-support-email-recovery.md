# #1018 Support email recovery

[Issue #1018](https://github.com/Corely-AI/corely/issues/1018) tracks four
findings from the [Corely AI Support epic](https://github.com/Corely-AI/corely/issues/986).
Branch `1018-support-email-recovery` targets `development`.

- A confirmed first request rejection closes the approval as failed. A later
  rejection cannot resolve ambiguity about an earlier attempt with the same key.
- The routing guard rejects the configured sender, Reply-To and receiving
  subdomain as customer destinations, including when a worker rechecks approval.
- A current reviewer can explicitly confirm a new reply when a paused approval
  was never attempted and the original reviewer has lost access. The old
  approval is retired and audited in the same transaction.
- Reply headers target the latest applied customer message. The conversation
  continues to display messages in receipt order.

The change extends the existing reply, receipt and confirmation flow. See the
[operator guide](../backend/support-email-setup.md#human-confirmed-replies).
No database migration or configuration change is required.

## Verification

- The focused Vitest run passed 24 cases across reply and normalization suites.
  The reply tests exercise intercepted Resend SDK responses for validation and
  rate-limit rejection, ambiguous retries, replaced reviewers, and support aliases.
- The Helpdesk PostgreSQL suite passed 24 cases on disposable PostgreSQL 16
  with all 43 repository migrations applied. The delayed-receipt case checks
  reply headers and conversation ordering independently.
- API typecheck and bundle, email package typecheck and build, and the
  repository architecture check passed.

## Browser evidence

The Docker Backoffice typecheck and production bundle passed. Playwright
passed both Chromium cases in the Helpdesk reply spec against the local
Backoffice, API and a separate disposable PostgreSQL database. The test
fixtures simulate the reply and delivery endpoints. Account login and
workspace settings use the local API.

- [Desktop reviewer replacement](1018-assets/desktop-reviewer-replacement.png),
  1440 × 900. With an approved AI proposal, the manual composer becomes
  available after verified reviewer replacement or definitive delivery failure.
- [Phone reviewer replacement](1018-assets/phone-reviewer-replacement.png),
  390 × 844. The reviewer sees the recoverable approval, confirms a new reply,
  and exercises the uncertain-delivery block. The test verifies that leaving
  the confirmation by keyboard sends nothing.
