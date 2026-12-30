# #998 Authenticated mobile support

Ticket [#998](https://github.com/Corely-AI/corely/issues/998) under [#986](https://github.com/Corely-AI/corely/issues/986) uses the channel and review boundary from [#997](https://github.com/Corely-AI/corely/issues/997). The implementation lives on `998-authenticated-mobile-support`. The [private pilot integration handoff](../backend/mobile-support.md) covers trusted product identity, registration, session exchange and revocation, protected offline queues, and the synthetic journey.

## Verification

- The isolated PostgreSQL 16 database applied 43 repository migrations. All 22 Helpdesk PostgreSQL tests passed. The mobile HTTP test covered two signed-in accounts, separate web/mobile identity namespaces, denied cross-account thread and attachment access, rotation and revocation, product session expiry, idempotent retry, operator reply, and intake pause. It rejects a mismatched account binding on a new message and non-JSON input on the mobile transport. The mocked screenshot storage adapter exercised the download authorization gate before signing a synthetic URL.
- Three API-client unit tests passed account-affinity replay protection, persisted replay after an ambiguous response, duplicate-key payload checks, reconciliation after restarting the queue, and cursor transmission with a scoped bearer. The architecture check passed.
- The local Docker API build and API typecheck passed. The compiled service returned healthy, denied anonymous access, issued a bound principal, reported an unconfigured workspace as unavailable for intake, and denied mismatched and revoked sessions. Both website and mobile transport handlers returned bounded errors without echoing invalid JSON. Production mail, environment, accounts, and product applications were outside this test.
- The synthetic reference journey passed on desktop Chrome at 1440 × 900, Chrome with a 390 × 844 touch viewport, and Chrome 103 on an Android 13 AVD with a 1080 × 2280 portrait display. The journey sends a message, reopens it after an operator publishes a response, queues a follow-up offline, and replays it once after reconnecting. Signing in as the other test account shows an empty conversation list. The email link remains available alongside the in-app entry point.
- Product authentication, private pilot enrollment, and app release belong to the product owner and are tracked separately.

## Browser evidence

- Desktop [approved reply](998-assets/desktop-approved-reply.jpg) and [offline recovery](998-assets/desktop-offline-queue.jpg).
- Narrow Chrome [approved reply](998-assets/narrow-approved-reply.jpg), [offline recovery](998-assets/narrow-offline-queue.jpg), and [delivered follow-up](998-assets/narrow-follow-up.jpg).
- Android Chrome [approved reply](998-assets/android-approved-reply.jpg), [queued while disconnected](998-assets/android-offline-queue.jpg), [retry and email fallback](998-assets/android-offline-retry.jpg), and [delivered follow-up](998-assets/android-follow-up.jpg).
