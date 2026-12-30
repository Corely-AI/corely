# Finance follow-ups

Open **Follow-ups** from the Finance Inbox or a payment batch. The view uses current owner records for overdue vendor bill and expense claim reviews, outstanding balances, and missing credit evidence on confirmed supplier top-ups. Each item links to its owner. Review offsets start when the owner last submitted the item for review and fall back to the received date for older records. Payment offsets start on the owner's due date when present. Credit offsets start on the most recent active owner payment date, whether or not a bill appears in a payment batch. Both views use the same bill reference for credit reminders.

Workspace administrators can configure a recipient and required workspace role for each kind of follow-up. Delivery also requires the recipient to remain eligible in the owning finance module. Set the workspace time zone, quiet hours, due offsets, reminder interval, and maximum attempts in **Workspace reminder settings**. With reminders off, overdue items still appear for manual work. When in-app reminders are enabled, select **Start reminders** for an item.

Snooze, reassign, or dismiss an item with a reason. The history is available to the assignee and workspace administrators who retain owner access. If the optional external draft channel is enabled, the operator can explicitly confirm creating a neutral text draft for manual review.

The API uses the authenticated workspace under `/finance-inbox/follow-ups`. State changes use current owner and follow-up revisions. The application stores scoped preferences and decisions in extension storage. The existing delayed outbox handles reminders. Before notifying, it rechecks the owner item, recipient membership and role, settings revision, and attempt limit. Duplicate jobs and superseded revisions have no effect. Notification text and links omit amounts, counterparties, and evidence details.

Disable scheduled reminders in workspace settings to stop pending deliveries. Previously saved follow-up decisions remain available alongside the owner records. No schema migration is required.
