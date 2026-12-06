# #703 Send preparation and unlock coaching meeting access

- Issue [#703](https://github.com/Corely-AI/corely/issues/703).
- Draft [PR #713](https://github.com/Corely-AI/corely/pull/713), stacked on [#702](https://github.com/Corely-AI/corely/issues/702).
- Booking snapshots the questionnaire, reminder email, lead time and HTTPS meeting URL at checkout. Prep requires a confirmed native Booking and a still-upcoming session. If the appointment is confirmed inside the lead window, the confirmation event attempts delivery immediately.
- The scoped response link uses a stable token. Submission serializes retries and produces one response document and delivery event. The assigned coach can download the preparation PDF from CRM. The client receives the meeting URL after submission.

## Verification

- Ten focused Vitest checks passed across preparation dispatch, answer validation, scoped access and CRM history. Checks used a fixed clock, injected test email sender and synthetic records.
- Contracts typecheck, contracts build and Prisma client generation passed. The full API and Docker-backed browser flow remain pending.
- Chromium rendered the existing service and CRM components at 1280 × 900. On a 390 × 844 phone viewport, it verified that submission sent the entered answer and displayed the completion message. The fixture supplied synthetic API or query data to all three surfaces. A running database, email provider, and meeting destination were outside this fixture.

## Screenshots

- [Booking service settings](assets/703-coaching-preparation/service-settings.png)
- [Preparation questionnaire on a phone](assets/703-coaching-preparation/client-phone.png)
- [CRM preparation due](assets/703-coaching-preparation/crm-due.png)
- [CRM ready for session](assets/703-coaching-preparation/crm-ready.png)
