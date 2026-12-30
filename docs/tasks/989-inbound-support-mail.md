# #989 Customer support email intake

## Tracking

- [#989](https://github.com/Corely-AI/corely/issues/989), part of [#986](https://github.com/Corely-AI/corely/issues/986).
- Prerequisites [#987](https://github.com/Corely-AI/corely/issues/987) and [#988](https://github.com/Corely-AI/corely/issues/988).
- Branch `989-inbound-support-mail`. Initial tests used disposable join `236710ec676e5b0bf0a8a186bc0ae28291511e9d` above customer queue `2c24bbcfd1aad7b680abf20a4e55680f5c8fc7d9` and receiving configuration `d638f35a0ab0e3fdd937a52bbfcbe6a028e41bb7`. Publish ticket-only changes after both prerequisites integrate, then verify the actual base and head.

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
thread membership. Unknown references, ambiguous threads, sender mismatch,
duplicate Message-IDs, automatic mail and spam-marked mail are sent to reviewer
quarantine. Ordinary HTML, links and remote images are never rendered by intake.

An accepted message creates a scoped conversation with its provider timestamp or
increments the version of an existing conversation. Waiting or resolved work
returns to the queue. Valid PNG/JPEG screenshots use private Documents and
ticket-scoped download authorization. Inline media and unsupported attachments
stay outside the private file collection. Failed retrieval and missing
screenshots are actionable in the intake review page. A reviewer’s quarantine
release creates a separate conversation and leaves sender verification unchanged.
No acknowledgments or customer replies are sent by this ticket.

Pausing preserves existing receipts. After resuming, reviewers can retry paused
work even if the opaque address rotated in the interim. The resumed work remains
bound to its original workspace. New callbacks to inactive addresses fail closed.
To roll back, first pause the pilot recipient copy and the workspace receiving
address. Keep receipts, thread references, documents and application records.
Follow the [Helpdesk rollback boundary](../backend/helpdesk.md#customer-support-queue)
before switching to a build that predates customer queue isolation.

## Verification

| Check                                                                              | Result and boundary                                                                                                                                                                                                     |
| ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm prisma:migrate` and `pnpm prisma:generate`                                   | Clean PostgreSQL 17 applied 42 migrations. A separate disposable database received the prior queue migration and a synthetic IT record, then applied the email intake migration. The existing record kept its IT scope. |
| `vitest run --workspace vitest.workspace.int.ts support-tickets.int.test.ts`       | Eleven passed on the isolated `helpdesk_test_989` database, including signed acceptance, duplicate receipts, screenshot retry and private download, follow-up, quarantine and pause/rotation.                           |
| `vitest run --workspace vitest.workspace.int.ts support-email-routing.int.test.ts` | Two passed on the isolated `corely_988_test_989` database.                                                                                                                                                              |
| `vitest run --workspace vitest.workspace.ts support-email-normalization.spec.ts`   | Three passed for provider normalization, Unicode text, HTML suppression, verification and threading.                                                                                                                    |
| `pnpm arch:check`                                                                  | Passed.                                                                                                                                                                                                                 |

## UI/UX verification

The new customer queue entry is **Email intake review**. Verify the review
screen and accepted-email conversation as a designated reviewer. The Playwright
case uses a signed synthetic webhook and the actual outbox worker, with only
provider responses supplied by its test fixture. It covers denial, delayed
retrieval, keyboard retry, quarantine release and narrow layout. Live provider
delivery, spam handling and forwarding topology remain in [#996](https://github.com/Corely-AI/corely/issues/996).
