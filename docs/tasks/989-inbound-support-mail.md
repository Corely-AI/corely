# #989 Customer support email intake

## Tracking

- [#989](https://github.com/Corely-AI/corely/issues/989), part of [#986](https://github.com/Corely-AI/corely/issues/986).
- Prerequisites [#987](https://github.com/Corely-AI/corely/issues/987) and [#988](https://github.com/Corely-AI/corely/issues/988).
- Branch `989-inbound-support-mail`. Initial tests used disposable join `236710ec676e5b0bf0a8a186bc0ae28291511e9d` above customer queue `2c24bbcfd1aad7b680abf20a4e55680f5c8fc7d9` and receiving configuration `d638f35a0ab0e3fdd937a52bbfcbe6a028e41bb7`. Publish ticket-only changes after both prerequisites integrate, then verify the actual base and head.
- Ticket changes were reapplied to integrated `development` at `562ea2a86405d9be703c7f9e8e66cf11b256c3fc`, with #987 and #988 present.

## Scope and implementation

The existing signed Resend callback admits an ordinary message only after resolving
a current, unambiguous `inbound.corely.one` address. An Issues-owned receipt and its
ID-only outbox job commit together before acknowledgment. A global provider ID can
be bound once. Replays consume no new receipt or customer ticket. A setup probe
continues down the separate settings path.

Worker retrieval requests CID HTML from the fixed Resend API origin and bounds the
response. Issues stores a bounded plain-text projection and uses Resend’s
provider-computed DMARC result to screen the original From address. Message
headers that claim authentication are excluded from that decision. Subject is
for display. Scoped Message-ID references and a matching participant determine
thread membership. Unknown references, oversized reference lists, ambiguous threads, sender mismatch,
duplicate Message-IDs, automatic mail and spam-marked mail are sent to reviewer
quarantine. Ordinary HTML, links and remote images are never rendered by intake.

An accepted message creates a scoped conversation with its provider timestamp or
increments the version of an existing conversation. Waiting or resolved work
returns to the queue. Valid PNG/JPEG screenshots use private Documents and
ticket-scoped download authorization. Inline media and unsupported attachments
stay outside the private file collection. Inline media leaves room for ordinary
screenshots, and content omitted at the attachment limits is marked on the
conversation. Failed retrieval and missing screenshots are actionable in the
intake review page. For an attachment failure, a designated reviewer can retry
or explicitly continue with the text and any available screenshots. The
conversation shows a warning when a screenshot is skipped. A reviewer’s
quarantine release creates a separate conversation and leaves sender
verification unchanged.
No acknowledgments or customer replies are sent by this ticket.

Pausing preserves existing receipts. After resuming, reviewers can retry paused
work even if the opaque address rotated in the interim. The resumed work remains
bound to its original workspace. A signed callback for the current paused
address receives a retryable response before Corely acknowledges any new
receipt. The provider must retry or an operator must replay the delivery after
resuming. Delivery can still be missed if the provider stops retrying and its
replay window expires while receiving is paused. Unknown and rotated addresses
remain closed.

A receipt still queued after 15 minutes without an update appears as stalled in
the review list. An authorized reviewer can retry it. The retry advances the
receipt version and queues replacement work together. An earlier worker
cannot apply a changed version, and a competing retry cannot advance it twice.

To roll back, first pause the pilot recipient copy and the workspace receiving
address. Keep receipts, thread references, documents and application records.
Follow the [Helpdesk rollback boundary](../backend/helpdesk.md#customer-support-queue)
before switching to a build that predates customer queue isolation.

## Verification

| Check                                                                              | Result and boundary                                                                                                                                                                                                                                                                  |
| ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `pnpm prisma:migrate` and `pnpm prisma:generate`                                   | Clean PostgreSQL 17 applied 42 migrations. A separate disposable database received the prior queue migration and a synthetic IT record, then applied the email intake migration. The existing record kept its IT scope.                                                              |
| `vitest run --workspace vitest.workspace.int.ts support-tickets.int.test.ts`       | Fourteen passed on the isolated `helpdesk_test_989` database, including signed acceptance, duplicate receipts, screenshot retry and private download, reviewer-only continuation, Unicode-safe ticket excerpts, follow-up, quarantine, pause and provider replay, and stalled retry. |
| `vitest run --workspace vitest.workspace.int.ts support-email-routing.int.test.ts` | Two passed on the isolated `corely_988_test_989` database.                                                                                                                                                                                                                           |
| `vitest run --workspace vitest.workspace.ts support-email-normalization.spec.ts`   | Six passed for Unicode boundaries, HTML suppression, verification, threading, reference limits and attachment metadata limits.                                                                                                                                                       |
| `pnpm arch:check`                                                                  | Passed.                                                                                                                                                                                                                                                                              |

## UI/UX verification

The rebased Docker API build and scoped API typecheck passed after rebuilding its
Config and Contracts outputs. It returned HTTP 200 on local health and 401 for a
review request without authentication. The Docker production Backoffice build
and scoped Web typecheck passed. The standalone
`pnpm --filter @corely/web-features typecheck` passed on the frozen host
workspace after building `@corely/offline-core` and `@corely/offline-web`. The
filtered Web image initially lacked the existing hoisted
`vitest-mock-extended` fixture dependency for Web Shared specs.

The new customer queue entry is **Email intake review**. Verify the review
screen and accepted-email conversation as a designated reviewer. The Playwright
case uses a signed synthetic webhook and the actual outbox worker, with only
provider responses supplied by its test fixture. It covers denial, pause and
provider replay, delayed retrieval, stalled retry, attachment recovery, keyboard interaction,
quarantine release and narrow layout. Live provider
delivery, spam handling and forwarding topology remain in [#996](https://github.com/Corely-AI/corely/issues/996).

The first worker call reported the existing `identity.user.logged_in` fixture
events as unhandled. The final Playwright case checks that this tenant’s intake
jobs reach `SENT` and verifies the visible outcome of each action.

Chromium passed on the Docker API, the production Backoffice preview and
disposable PostgreSQL. Screenshots from the passing runs show the designated
reviewer in English with synthetic data.

- [Desktop review and recovery](./989-assets/desktop-email-review.jpg), 1440 × 900. The review queue shows stalled, quarantined and failed retrieval work.
- [Phone stalled retry](./989-assets/phone-stalled-email.jpg), 390 × 844. Retrying advanced the pending receipt and produced one customer conversation after the old and new jobs ran.
- [Phone quarantine release confirmation](./989-assets/phone-email-release.jpg), 390 × 844. Enter opened the dialog, Escape returned focus, and confirmation created the separate conversation. The accepted email detail stayed within the viewport.
- [Phone attachment recovery confirmation](./989-assets/phone-email-without-screenshot.jpg), 390 × 844. The reviewer confirms that the email text and any retrievable screenshots will be kept.
- [Desktop attachment recovery result](./989-assets/desktop-email-attachment-warning.jpg), 1440 × 900. The email text and the omitted attachment warning appear together in the saved conversation.

Run the browser case only with a dedicated local `helpdesk_test_989_e2e`
database. Mount `apps/e2e/tests/helpdesk/fixtures/support-email-provider.mjs` as a
Node preloader in the test API and bind a host fixture directory read only into
that container. Set `NODE_ENV=test`, `SUPPORT_EMAIL_FIXTURE_DIRECTORY` to the
mounted path, and `RESEND_API_KEY=support-989-synthetic` in the test API. Set matching loopback
`API_URL`, `HELPDESK_E2E_WEB_ORIGIN`, and `DATABASE_URL` for Playwright. Use a
locally generated test signing key and worker token. Set the test API’s
`SUPPORT_EMAIL_RESEND_WEBHOOK_SECRET` to `whsec_` followed by the same Base64
key supplied to Playwright as `SUPPORT_EMAIL_E2E_SECRET_BASE64`. Set
`WORKER_API_SERVICE_TOKEN` in the API to the test token supplied to Playwright
as `SUPPORT_EMAIL_E2E_WORKER_TOKEN`. Set `SUPPORT_EMAIL_E2E_PROVIDER_DIR` to
the corresponding host fixture directory.

```sh
pnpm --dir apps/e2e exec playwright test --config playwright.helpdesk.config.ts support-email-intake.e2e.spec.ts
```
