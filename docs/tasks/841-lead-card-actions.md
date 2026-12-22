# Lead card actions

Open **CRM → Leads → Board** to email, log a call or schedule a follow-up on an open inquiry. The shortcuts stay on the board, preserving the selected filters and leaving the card link and drag handle available separately.

Email opens the CRM composer for the selected lead and offers the approved sender mailboxes. The composer uses the inquiry email or the linked person's email when available. Choose the recipient contact explicitly if the address is ambiguous. Review the draft before sending. The sender mailbox stays selected while a draft is open. If a mailbox refresh fails, retry from the dialog. Use **New message** to clear the draft before switching mailboxes. If delivery has started and the receipt is unresolved, use **View review and status** to resume the same attempt, or confirm **Clear and start new** to discard it. CRM Mail verifies the recipient, mailbox access and consent again at send time.

Log call records notes on the inquiry. Schedule follow-up creates a task at the selected local date and time. Both use the existing activity API and refresh the board and timeline after saving. The dialog stays open if a board refresh moves the lead to another column. When a save fails, reopening the dialog and retrying the same activity reuses its request key.

## Verification

The signed-in Chromium scenario uses synthetic leads, saves a call and a task, and checks their timeline and focus restoration. Its email review uses a synthetic receipt and stops before sending. The CRM Mail integration suites verify execution with mocked providers.

- [Desktop call dialog](./841-assets/lead-card-log-call.png)
- [Phone follow-up dialog](./841-assets/lead-card-follow-up-phone.png)
- [Email recording recovery](./841-assets/lead-card-mail-recovery.png)
