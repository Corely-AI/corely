# 940 · Track Resend opens and link clicks in CRM

## Tracking and outcome

- [Corely issue #940](https://github.com/Corely-AI/corely/issues/940) builds on [saved draft delivery](https://github.com/Corely-AI/corely/pull/937).
- Branch `940-crm-resend-tracking` targets `development` from `683274233`.
- Contact timelines show the first tracked open, event counts and recent link clicks on the original Resend outreach email. This covers CRM mailbox outreach tied to a timeline activity, including saved drafts.

## Reuse and plan

Reuse the existing signed Resend webhook, provider message ID, mailbox read policy and outreach row on the timeline. Store engagement summaries and webhook deduplication markers in CRM Mail extension storage. Plain-text outreach keeps its text version and uses an escaped HTML alternative for provider tracking on new reviews. Other providers and the campaign batch reporting flow retain their existing behavior.

## Verification

- All 15 mailbox delivery integration tests passed with Docker PostgreSQL and a fake sender. Signed synthetic requests verified out-of-order events, duplicate webhook deliveries, preserved delivery status, and mailbox read revocation. The saved-draft test verified its text and link destination.
- API and web-features type checks and five focused CRM UI tests passed.
- The review follow-up exercised generic, pre-tracking, and tracked Resend retries with one-click unsubscribe configured. The tests compared complete provider requests across retry and checked that delivery receipts retained their original storage shape.

## UI evidence

The production outreach component was rendered on desktop and phone with a synthetic mailbox response. The click list opened from the keyboard, zero-event mail displayed zero counts, and denied mailbox access hid engagement.

- [Desktop contact timeline](940-assets/resend-tracking-desktop.png), 1280 × 800
- [Phone contact timeline](940-assets/resend-tracking-phone.png), 390 × 844

## Impact and remaining work

The implementation needs no database migration. Production activation requires the existing Resend webhook subscription and tracking settings for the sending domain. See the [CRM mail setup](../backend/crm-communications-privacy.md#resend-outreach-engagement).
