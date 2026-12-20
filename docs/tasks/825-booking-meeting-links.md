# 825. Set up meeting links after booking

- [Issue #825](https://github.com/Corely-AI/corely/issues/825)
- [Draft PR #826](https://github.com/Corely-AI/corely/pull/826)
- Branch `825-booking-meeting-links` targets `development` at `9b015fd93`.
- Confirmed paid coaching bookings gain a Meeting card in Booking details. Assigned coaches can connect Google Calendar and create a private event with Meet. The assigned coach or a workspace manager can paste an HTTPS participant link. The verified coaching receipt releases the current link after confirmation and any required preparation.
- Booking owns the meeting record. Integrations owns Google account consent and the Calendar adapter. Classes can use the shared cards and provider when its own session flow is wired. See [appointment meeting links](../backend/appointment-meetings.md).

## Verification

- The Docker PostgreSQL fixture accepted all 33 checked-in migrations. This change uses `ext.kv` and adds no schema migration.
- Thirty tests passed across the booking and coaching use cases, the Google adapter, and the API dependency-injection smoke suite. The paid coaching hold integration test also passed against the isolated Docker database.
- Targeted ESLint, web typecheck and build, and `pnpm arch:check` passed. The API typecheck reports existing AI SDK type-version mismatches and an invoice appointment type error in files outside this change.
- The checked-in `Dockerfile.api` could not build `@corely/testkit` because `tsdown` was missing at its workspace path. Local container validation uses a temporary copy that installs workspace dependencies after copying all package manifests.
- The isolated API health and web booking detail route returned HTTP 200. The proxied meeting endpoint returned HTTP 401 without authentication, and the Google callback returned HTTP 400 without state.
- Chromium exercised the actual Booking details and coaching receipt screens in a local Vite fixture. The fixture supplied synthetic API responses. The desktop path covered keyboard entry, HTTPS validation, manual save, the simulated consent return, provider failure and retry. The phone path covered preparation pending, ready to join, and cancellation. The ready receipt shows the current appointment time.
- A live Google account and real email delivery require a configured test workspace. The Google adapter tests use controlled responses and verify that the calendar event has no guest invitation.

## UI evidence

- [Host manual link, 1280 × 900](825-assets/host-manual-desktop.png)
- [Host Google retry and manual option, 1280 × 900](825-assets/host-google-retry-desktop.png)
- [Guest preparation pending, 390 × 844](825-assets/guest-preparation-phone.png)
- [Guest join action, 390 × 844](825-assets/guest-join-phone.png)

The examples use the English locale and a Europe/Berlin browser time zone. The production routes are `/booking/bookings/:id` and `/w/:workspaceSlug/coaching/:serviceId?receipt=:engagementId`.
