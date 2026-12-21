# 825. Set up meeting links after booking

- [Issue #825](https://github.com/Corely-AI/corely/issues/825)
- [PR #826](https://github.com/Corely-AI/corely/pull/826)
- Branch `825-booking-meeting-links` targets `development` and started at `9b015fd93`.
- Confirmed paid coaching bookings gain a Meeting card in Booking details. Assigned coaches can connect Google Calendar and create a private event with Meet. The assigned coach or a workspace manager can paste an HTTPS participant link. The verified coaching receipt releases the current link after confirmation and any required preparation.
- Booking owns the meeting record. Integrations owns Google account consent and the Calendar adapter. Classes can use the shared cards and provider when its own session flow is wired. See [appointment meeting links](../backend/appointment-meetings.md).
- The Coaching sessions list and engagement detail open the canonical Booking details. Legacy sessions keep their existing meeting display.
- Rollout preserves preparation snapshots and defers per-booking meeting setup until the API and background runners support it. For appointments confirmed before host assignments were stored in Booking, the checkout identifies the assigned coach. Google event retries use the original Calendar account and a reconciliation job saved before the Calendar request.

## Verification

- The Docker PostgreSQL fixture accepted all 33 checked-in migrations. This change uses `ext.kv` and adds no schema migration.
- All 47 focused tests passed across booking and coaching use cases, the Google adapter, paid coaching hold integration, and API dependency injection. Regression checks cover legacy checkout serialization and host assignment, Calendar account replacement, missing conferencing, and durable cleanup if the original provider request is interrupted.
- Targeted ESLint, web typecheck and build, and `pnpm arch:check` passed. The API typecheck reports existing AI SDK type-version mismatches and an invoice appointment type error in files outside this change.
- The checked-in `Dockerfile.api` could not build `@corely/testkit` because `tsdown` was missing at its workspace path. Local container validation uses a temporary copy that installs workspace dependencies after copying all package manifests.
- The isolated API health and web booking detail route returned HTTP 200. The proxied meeting endpoint returned HTTP 401 without authentication, and the Google callback returned HTTP 400 without state.
- Chromium exercised the actual Booking details and coaching receipt screens in a local Vite fixture. The fixture supplied synthetic API responses. The desktop path covered keyboard entry, HTTPS validation, manual save, the simulated consent return, provider failure and retry. The phone path covered preparation pending, ready to join, and cancellation. The ready receipt shows the current appointment time.
- In the isolated Docker workspace, a customer started from the public booking link, used a verification link from the local inbox, completed sandbox payment and signed a synthetic agreement. The coach saved a manual link after confirmation. The customer saw preparation pending until submitting the questionnaire. A fresh browser with the verification link showed **Join online** at phone width, and an unverified receipt had no join action.
- The local mail inbox and object storage emulator handled test deliveries and agreements. The fixture used a synthetic tax profile. Invoice PDF email reported a separate delivery error in the sandbox.
- The assigned coach connected a Google account through the localhost-only Calendar client and created a real Meet on that same booking. The verified customer opened the Meet lobby from **Join online**. Rescheduling briefly hid the link during synchronization, then showed the new appointment time with the same Meet URL. The ready notice reached the test inbox. Cancellation completed Calendar cleanup through the background handler and removed the guest join action.
- The legacy-link follow-up passed 12 focused tests. Docker-backed Chromium verified that both Coaching host views show the snapshot URL beside **Booking details** while Google Meet is pending and hide the legacy URL once Booking stores a replacement.
- The Calendar cleanup follow-up passed 50 focused tests, including replacement during an in-flight Google request and preservation of the same Meet room. In the isolated Docker workspace, a fresh customer booking completed sandbox payment, signing, and preparation. From Booking details, the coach created a real Meet, saved a different manual link, and rescheduled. The verified customer receipt showed the manual link and new time. The cleanup job completed, and Google Calendar returned `cancelled` for the original event. This follow-up changed the backend behavior and used the existing host and guest screens.

## UI evidence

- [Host manual link, 1280 × 900](825-assets/host-manual-desktop.png)
- [Host Google retry and manual option, 1280 × 900](825-assets/host-google-retry-desktop.png)
- [Guest preparation pending, 390 × 844](825-assets/guest-preparation-phone.png)
- [Guest join action, 390 × 844](825-assets/guest-join-phone.png)
- [Verified phone receipt from Docker with the manual link, 390 × 844](825-assets/guest-sandbox-manual-phone.png)
- [Verified phone receipt after rescheduling the real Google Meet, 390 × 844](825-assets/guest-sandbox-google-phone.png)
- [Verified phone receipt after cancelling the real Google Meet, 390 × 844](825-assets/guest-sandbox-cancelled-phone.png)
- [Coaching sessions navigation from Docker, 1280 × 900](825-assets/coach-sandbox-sessions-desktop.png)
- [Coaching sessions with the legacy link while Meet is pending, 1280 × 900](825-assets/coach-legacy-link-pending.png)

The examples use the English locale and a Europe/Berlin browser time zone. The production routes are `/booking/bookings/:id` and `/w/:workspaceSlug/coaching/:serviceId?receipt=:engagementId`.
