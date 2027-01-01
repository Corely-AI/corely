# 1042 Coaching programmes, client assistant and community translations

## Tracking and outcome

- Issue: [#1042](https://github.com/Corely-AI/corely/issues/1042)
- Branch: `1042-coaching-programmes-assistant-translations`, PR base `development`
- Goal: build the three capabilities that `/coaching` listed as "Not available yet", then describe them on the page as they work.
- Scope exclusions: instalments and partial refunds, client self-service rescheduling, an assistant across several engagements, translations of apps other than Coaching, and production release.

## Reuse and plan

| Capability       | Reused                                                                                           | Added                                                                                          |
| ---------------- | ------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------- |
| Programmes       | Paid coaching checkout, invoice, Corely Sign, Booking holds, preparation and debrief per session | Session count and interval on the service, scheduling after signature, a coach scheduling card |
| Client assistant | Client document links, stored questionnaire answers, the shared AI text port, prompt registry    | One public question endpoint, an opt-in per service and a question limit                       |
| Translations     | Locale catalogs, extension storage, audit, coaching permissions                                  | Suggestions, review, a community link per language, approved text applied over the catalog     |

The migration adds one nullable column and an index, `CoachingSession.bookingHoldId`. Translations use extension storage and add no table.

Behavior is documented in [Coaching Engagements](../features/coaching-engagements.md).

## Verification

Checked on 2027-01-01 on Windows, against a throwaway PostgreSQL container with synthetic data. Email delivery and payment providers were not connected. The coaching API tests, the web tests and the api and web typechecks were repeated after rebasing onto `development` at `4d0fedeb6`. The other checks ran on `0005fc604`.

| Command or manual check                                                                                           | Result and limits                                                                                                                |
| ----------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| API `vitest run src/modules/coaching-engagements src/modules/background/runtime/modules/coaching` with PostgreSQL | 114 passed, including the programme test on PostgreSQL                                                                           |
| API `vitest run src/modules/booking` and `src/modules/background` with PostgreSQL                                 | 60 and 57 passed. 14 and 3 skipped                                                                                               |
| API `vitest run src/modules/platform` with PostgreSQL                                                             | 76 passed, 15 skipped, 4 failed. The 4 menu and entitlement tests also fail with the coaching manifest from `development`        |
| Web `vitest run` for coaching, booking, CRM and app                                                               | 194 passed                                                                                                                       |
| web-shared, contracts and prompts `vitest run`                                                                    | 156, 56 and 8 passed                                                                                                             |
| web-features `vitest run`                                                                                         | 310 passed. 2 tests timed out under load and passed when run alone                                                               |
| `tsc --noEmit` in api, web, landing, web-shared, web-features, contracts, data and prompts                        | Passed                                                                                                                           |
| ESLint and Prettier on changed files, `pnpm arch:check`                                                           | Passed                                                                                                                           |
| Landing `pnpm build` and `pnpm check:seo`                                                                         | Passed, 25 SEO tests                                                                                                             |
| `pnpm locales:check`                                                                                              | 11,137 errors before and after. The failure exists on `development`; this change adds none                                       |
| `pnpm prompt:check`                                                                                               | Fails on `development` for 9 other files; none are in this change                                                                |
| `pnpm docs:check`                                                                                                 | Not run. `docs-site` is unchanged                                                                                                |
| Running API: client question                                                                                      | Answered with its two sources, "insufficient" without a supporting record, "unavailable" after the service setting is turned off |

## UI/UX evidence

Checked in Chrome at 1280×900 and 390×844 with synthetic data. No sideways page scroll on any of these screens. The Backoffice and client pages were checked in the dark theme only. Safari, Firefox and a screen reader were not tested.

The assistant's answer in the screenshots comes from a local stand-in for the AI service. The answer quality of a real model was not checked.

| State                               | Evidence                                                                                                             |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Programme and assistant settings    | [Desktop](1042-assets/programme-settings.png), [phone](1042-assets/programme-settings-mobile.png)                    |
| Client books a programme            | [Desktop](1042-assets/programme-booking.png), [phone](1042-assets/programme-booking-mobile.png)                      |
| Client sees all sessions            | [Desktop](1042-assets/programme-receipt.png), [phone](1042-assets/programme-receipt-mobile.png)                      |
| Coach schedules an open session     | [Desktop](1042-assets/programme-engagement.png), [phone](1042-assets/programme-engagement-mobile.png)                |
| The chosen time is taken            | [Desktop](1042-assets/programme-slot-taken.png)                                                                      |
| Session number on the client record | [Desktop](1042-assets/client-record.png)                                                                             |
| Client question answered            | [Desktop](1042-assets/client-assistant.png), [phone](1042-assets/client-assistant-mobile.png)                        |
| No supporting record                | [Desktop](1042-assets/client-assistant-no-answer.png)                                                                |
| Community suggestion, Spanish       | [Phone](1042-assets/translation-guest-mobile.png)                                                                    |
| Coach reviews it                    | [Desktop](1042-assets/translation-review.png)                                                                        |
| Approved text on the client page    | [Desktop](1042-assets/translation-applied.png)                                                                       |
| Landing section                     | [English](1042-assets/landing-en.png), [German](1042-assets/landing-de.png), [phone](1042-assets/landing-mobile.png) |

Interactions checked in the browser:

- Settings save and are still there after a reload.
- A taken time is refused and the chosen value is kept. A free time is scheduled and the session leaves the list.
- Turning the assistant off stops it for a client who already has a document link.
- A suggestion that drops a placeholder cannot be sent. An approved text appears on the client page, and withdrawing it restores the original after a reload.
- A revoked community link shows an explanation instead of the texts.
- The landing section renders in all ten languages.

Found and fixed during these checks: the booking status page included the coach's buffer in the appointment time, the engagement page had no content inset, and the client record gave two cards the same React key.

## Code review on 2027-01-01

CodeRabbit skipped the pull request because of its size. The full change was reviewed by its author and by two separate AI reviewers that had not seen the implementation work. They found no double booking and no access to another client's, workspace's or tenant's data. Fixed, with a regression test where marked:

- A workspace without a booking studio sold programmes in UTC, so later sessions moved by an hour when the clocks changed. The coach's own time zone is now used (test).
- A sold programme could not be rescheduled after its service returned to standard booking (PostgreSQL test).
- A partial refund blocked scheduling, and a fully refunded programme still listed sessions to schedule (PostgreSQL test).
- Preparation emails continued after a full refund (test). A programme refunded before its schedule email no longer sends one.
- One skipped debrief kept a finished programme open (test).
- An export was never rebuilt and left out the earliest sessions of programmes with more than 50.
- The scheduling card stayed outdated after a refused request.
- A failed AI reply was shown as "your records do not answer this question" (test), one very long record blocked every answer (test), and failures were not logged.
- The assistant used UTC for single sessions in workspaces with a booking studio (test).
- An expired document link told the client to try again later instead of offering a new link (test).
- Approved texts of one workspace stayed visible in another (test).
- A failed background refresh discarded a translation being written (test).
- Two simultaneous reviews could both approve one suggestion (test), and community suggestions could block members (test).

Checks after the fixes: API coaching and booking with PostgreSQL 175 passed and 14 skipped. API background 56 passed and 3 skipped; one test timed out under load and passed when run alone. Web coaching, booking, CRM and app 197 passed. The api and web typechecks, ESLint, Prettier and `pnpm arch:check` passed. The screens were not opened in a browser again; the fixes change no layout.

A second review covered these fixes, by the author and one new AI reviewer. Fixed, each with a regression test:

- When the coach marked sessions complete out of order, the debrief of the session held last did not end the programme.
- A programme also stayed open when that debrief was submitted before an earlier session was marked complete.
- Exports were not rebuilt after a refund, a signature or a moved appointment, and listed the original time of moved and cancelled appointments. Every request now builds a new file with the current times.
- A long answer was still dropped when later sessions were already booked.
- A short connection problem showed the client's link as expired and discarded the typed question.

Two simultaneous translation reviews were also tested on PostgreSQL, and only one of them decides.

Checks after the second review: API coaching and booking with PostgreSQL 177 passed and 14 skipped, API background 58 passed and 3 skipped, web coaching, booking, CRM and app 198 passed. The same typechecks, lint and architecture check passed.

Left as they are:

- The client gets no email when the coach schedules or replaces a later session, and the coach gets no reminder to add its meeting link.
- The "meeting link is ready" email does not name the session, and the status page shows the link of the next session only.
- Community suggestions can only be rejected one at a time.

## Impact and remaining work

- Release order: migration, API, Backoffice, then the landing page. The landing page must not go out first.
- Single-session services are unchanged and need no backfill. An older API ignores the new column, but it would not schedule or complete programme sessions correctly once programmes have been sold.
- A refund does not cancel appointments that are already booked. The coach cancels them in Booking.
- The assistant needs the AI Copilot app in the workspace. Questions and the client's own answers go to the configured AI provider.
- The schedule email is in English, like the other paid coaching emails.
- The new texts in the nine languages other than English were not reviewed by native speakers.
- Payment, signing and email delivery were not exercised against the real providers.
- Deployment is not part of this ticket.
