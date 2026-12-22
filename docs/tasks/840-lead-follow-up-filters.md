# Lead board follow-up filters

Open **CRM → Leads → Board** to combine owner, source, overdue and awaiting-reply filters. The board keeps those selections in the URL, including when you open a card and return. Column counts use all matching leads in the authorized result. **Clear filters** resets the four follow-up filters and keeps the selected view and closed-lead setting.

The next follow-up is the earliest dated, open task, call or meeting linked to the inquiry. A past deadline is overdue, and a later deadline on the viewer's local calendar day is due today. An inquiry with no open, dated activity is unscheduled. Activity read permissions apply. The label and Overdue filter update as a deadline passes while the board is open.

Contact and reply dates come from confirmed CRM outreach and matched human replies for the inquiry in the active workspace. The board selects the latest activity among mailboxes the viewer can currently read. An inquiry appears under **Awaiting reply** once its Gmail or Microsoft 365 no-reply reminder has recorded a completed scan and the current approved mailbox history still covers the send. Resend reply tracking uses incoming webhook events, so the board shows an unconfirmed reply status until a matched human reply is recorded. Scan evidence is retained for the original outreach when a new reminder replaces it. Failed attempts, delivery bounces, suppression and opt-out can prevent a match.

The board refreshes lead status and follow-up data every 30 seconds while open. If follow-up or reply data is unavailable, the selected filters that need it pause and the board labels those results. If a request fails, use **Try again** to restore those filters.

The CSV export continues to use its existing Leads filters, including **Show closed leads** on the board.

## Signed-in Backoffice

The screenshots show the same synthetic inquiry with Manual and Overdue applied. Its New column has one match. The card shows the due date and the unconfirmed reply status.

- [Desktop at 1440 × 900](./840-assets/lead-follow-ups-filtered.png)
- [Phone at 390 × 844](./840-assets/lead-follow-ups-filtered-phone.png)
- [Paused filters during loading on desktop](./840-assets/lead-follow-ups-loading.png)
- [Paused filters and retry on phone](./840-assets/lead-follow-ups-retry-phone.png)
