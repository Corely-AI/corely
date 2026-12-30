# #1019 Website and mobile support conversation recovery

[Issue #1019](https://github.com/Corely-AI/corely/issues/1019) follows the channel review for [epic #986](https://github.com/Corely-AI/corely/issues/986). Branch `1019-support-channel-recovery` targets `development`.

## Behavior

- Closing website chat or moving to a different conversation clears an unsubmitted screenshot. The text draft stays available. A submitted message with uncertain delivery preserves its idempotency key and exact payload, and identifies the queued screenshot when the customer returns.
- The API returns HTTP 422 when the conversation has reached the screenshot limit. Website chat keeps the text editable and clears the rejected image. Paused intake still uses the original retry payload when it resumes.
- Moderation and reviewer replies record acceptance order under the existing transaction locks. This allows a newly released follow-up to reach the investigator even when the displayed conversation contains a later reviewer reply. Existing rows without an acceptance order use their stored display order.
- The mobile reference follows both conversation and message cursors. Results from older account loads cannot replace the active view.

## Verification

- All 23 Helpdesk integration cases passed against disposable Docker PostgreSQL 16 after applying the repository migrations. Releasing a held message after a reply makes the message eligible and preserves display order. A sixth attachment returns 422 without altering the conversation, and a text-only retry succeeds.
- Four targeted website controller and mobile outbox unit tests passed. Website typecheck and repository architecture checks passed.
- Narrow Chromium verified the mobile journey on the local signed-in reference fixture, including offline replay and cross-account isolation. After the real API journey, intercepted read responses supplied two pages of conversations and messages to exercise the 21st entries. [Mobile reply beyond the first page](1019-assets/mobile-second-page.jpg).

- Desktop Chromium at 1440 × 900 and narrow Chromium at 390 × 844 passed against the local website runtime and the rebuilt Docker API. Tests cover clearing an unsubmitted screenshot on close, preserving an exact paused retry, returning focus on Escape, and sending text after a mocked HTTP 422. [Desktop recovery](1019-assets/chat-screenshot-limit-desktop.jpg) · [Phone recovery](1019-assets/chat-screenshot-limit-phone.jpg).
- Docker API typecheck and bundle passed. The local website build surfaced pre-existing lint errors in the chat component and proxy. Those files now pass targeted ESLint checks with the same request/response behavior.

The fix adds no migration. Environments promoting the previously merged channel features need their existing `20261230173500_customer_support_async_channels` migration and compatible API and website runtime. Feature opt-in is handled by each workspace.
