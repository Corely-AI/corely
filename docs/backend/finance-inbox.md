# Finance inbox

Open **Finance inbox** in Purchasing or Expenses to find work you can see in the active workspace. Filter by source, next action, date range, or the visible record label and counterparty. Opening a row uses the owning app's detail screen. **Back to finance inbox** restores the view and its filters.

## Access and source behavior

- Supplier bills require Purchasing, the `purchasing.purchaseOrders` workspace capability, and `purchasing.read`. The inbox includes bills assigned to the active workspace. Older tenant-level bills with no workspace assignment remain available in the existing Purchasing list.
- Business expenses and receipts require Expenses and `expenses.read`. The receipt source includes drafts assigned to the signed-in user and unassigned drafts when that user can manage the workspace. Drafts already submitted to Expenses appear only through their expense record.
- Claims follow the existing Expenses and People app requirements. Employees can see their own claims, assigned reviewers can see submissions in their review queue, and bookkeepers can see claims after first approval. Claim summaries omit employee names, business purpose, internal notes, and receipt contents. Attachment downloads still go through their owner.
- Source availability reflects the workspace and role. A source outage preserves other results and offers a retry. The inbox has no combined total or cross-currency conversion. Each amount uses the scale stored by its owner.
- Review, payment, and accounting export are independent. If the owner has no visible state for an indicator, the inbox leaves it blank. A bill becomes overdue after its due date in the tenant time zone. Claims show the existing accounting export status when the viewer may see it. Supplier bill accounting export reflects the last archived revision for roles allowed to read Purchasing exports.

Route uploaded or forwarded originals by payer from the inbox. [Finance document routing](./finance-document-routing.md)

## Read API

`GET /finance-inbox` reads from the active workspace authorized by the current session. It supports `source`, `action`, `fromDate`, `toDate`, `q`, `pageSize` (1–50), and an opaque `cursor`. Dates are calendar dates. Search is case-insensitive over the visible row label and counterparty.

Responses report each source as `AVAILABLE`, `UNAVAILABLE`, or `FAILED`. The continuation is scoped to the active user, tenant, workspace, and filters. The service reauthorizes each request. It reads a bounded number of owner records per page, so a narrow filter can produce a page with no matches and a continuation. Restart from the first page after changing filters or if a source failed. If the record at the cursor was deleted, the API returns HTTP 400 and Retry starts again with the same filters. Results show the newest records first. Each owner orders equal timestamps by record ID. Across sources, equal timestamps at millisecond precision use the source order of supplier bills, receipt drafts, expenses, then claims. Records can leave the queue when acted on in the owning app.

The inbox reads existing owner records. To disable its read surface, remove both navigation entries, both app-shell routes, the shared inbox UI, and the read endpoint. If document routing is in use, follow its recovery guidance for owner guards and original access.
