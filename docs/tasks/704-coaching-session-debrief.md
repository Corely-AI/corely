# 704. Complete a coaching session and request a debrief

[Issue #704](https://github.com/Corely-AI/corely/issues/704)

The assigned coach completes the appointment from the CRM contact and can save a private session note. The client receives the session's debrief questionnaire from Backoffice. A completed appointment retains its delivery deadline and reports debrief delivery and submission status in the CRM contact.

The completion command uses a transaction and a session lock. Delivery retries retain the original one-time form link. The client response uses the existing coaching debrief PDF and the coach note stays exclusively in the assigned-coach history.

## Verification

The focused CRM history, session completion, and delayed debrief worker suites passed nine tests. They cover scoped reads, canonical Booking states, configured delay, one private note and one submission across retries, and cancellation.

Chromium rendered the [completion dialog](assets/704-coaching-session-debrief/704-crm-complete-session.png) and [pending debrief](assets/704-coaching-session-debrief/704-crm-debrief-pending.png) at 1440 × 900. At 390 × 844 it submitted the [Backoffice client form](assets/704-coaching-session-debrief/704-client-debrief-mobile.png) and rendered the [success state](assets/704-coaching-session-debrief/704-client-debrief-submitted.png). The UI checks used fixture API responses. The configured delay was checked in the focused worker tests.

The review follow-up exercised a required multiple-choice group in mobile Chromium at 390 × 844. Submitting with no selection showed the inline validation message. Selecting a single option allowed submission. Requests used synthetic API responses.

![Required checkbox group on mobile](assets/704-coaching-session-debrief/704-required-checkbox-mobile.png)
