# 835 CRM record outreach

## Tracking and outcome

- [Issue #835](https://github.com/Corely-AI/corely/issues/835)
- Branch `835-crm-outreach` targets `development`.
- CRM Mail handles provider acceptance, private mailbox message access and mailbox sync. CRM
  owns the timeline activity and conditional lead status updates.
- P2 was promoted on #835. An optional interval on approved lead outreach schedules an in-app
  notification for the owner. A newer scheduled send replaces the pending reminder in that
  workspace. The reminder is canceled on a matched human reply, tracked bounce, opt-out or
  suppression, or lead closure.
- Gmail and Microsoft 365 handle matched non-delivery reports during approved mailbox sync,
  updating the existing outreach activity and canceling its pending reminder.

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
- [Reminder review at 1200 px](./835-crm-outreach/835-reminder-review.png)
- [Reminder interval at 390 px](./835-crm-outreach/835-reminder-mobile.png)
- The reminder fixture checked the optional interval, range validation, reviewed value,
  Escape dismissal, and narrow layout. The PostgreSQL suite covers the deadline, duplicate
  jobs, interval replacement and the cancellation paths.
- The reminder integration suite runs synthetic Gmail and Graph responses through the provider
  clients and mailbox sync. It covers failed and delayed reports, wrong recipients, unrelated
  outbound identifiers, duplicate reports, and silent reminder jobs after a bounce.
- Review repairs cover exact Gmail reply matching, Resend replies received before their sent
  webhook, outcome sync before send-recording recovery, and a newer reply to an earlier send.
- Follow-up review fixtures cover a quoted Gmail sender name, Microsoft 365 legacy checkpoint
  upgrade and exact Sent Items lookup, and a due job that waits for an approved, complete
  mailbox check before it can notify.
- Reminder recovery fixtures cover future-dated history limits at review and send, a scan that
  resumes on page 21, repeated provider outages, and a worker replay after queuing a successor.
- [Cleared recipient picker](./835-crm-outreach/835-review-recipient.jpg)
- [Reopened follow-up dialog](./835-crm-outreach/835-review-follow-up.jpg)
- [Reply lookup retry](./835-crm-outreach/835-review-reply-error.jpg)
- [Reply lookup retry at 390 px](./835-crm-outreach/835-review-reply-error-mobile.jpg)
- See the draft pull request for the test results and outstanding live-provider checks.
