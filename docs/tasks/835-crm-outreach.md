# 835 CRM record outreach

## Tracking and outcome

- [Issue #835](https://github.com/Corely-AI/corely/issues/835)
- Branch `835-crm-outreach` targets `development`.
- CRM Mail handles provider acceptance, private mailbox message access and mailbox sync. CRM
  owns the timeline activity and conditional lead status updates.
- The P2 reminder workflow has no recorded promotion. Resend reply association
  requires Resend Receiving and a mailbox owner with read access. The timeline supports View email and a manual follow-up task.

## Verification

- Use the Resend event fixtures and Gmail and Outlook sync fixtures in `mail-delivery.int.test.ts`.
- The synthetic provider fixtures use review, send and retry for Resend, Gmail and Microsoft 365.
- Chromium component fixtures used synthetic mailbox data to verify the email preview,
  follow-up date field and restricted view.
- The Docker API and Web smoke test used a signed-in synthetic workspace. A lead moved to
  Contacted through the API. The Leads page filtered out a second New lead in English
  and German. The local image builds used clean source, installed the missing workspace
  dependencies and copied the Web patch files and shared assets for this smoke test.
- [Timeline at 1200 px](./835-crm-outreach/835-timeline.png)
- [Restricted timeline at 390 px](./835-crm-outreach/835-private-mobile.png)
- [Contacted filter at 1200 px](./835-crm-outreach/835-status-filter.png)
- See the draft pull request for the test results and outstanding live-provider checks.
