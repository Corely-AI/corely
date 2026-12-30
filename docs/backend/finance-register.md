# Finance register

Open **Finance register** from the shared Finance Inbox in Purchasing or Expenses. The register includes historical records, including completed supplier bills, company expenses and visible expense claims. The inbox continues to show records with work waiting.

Search by merchant, supplier, document reference, invoice number, category or a description visible to your role. Choose a payment or approval status, then filter by received, document or due date. Received dates reflect when the record entered its Corely owner. Oldest and newest sorting use this date. Records without a date for the selected field are excluded when a date range is set.

The register shows totals per currency for the current page. The owner read interfaces supply bounded pages, and several search fields are evaluated only after role-specific owner projection. A total across every page of filtered history is unavailable through these interfaces. Amounts use the source amount scale and keep currencies separate. Receipt drafts add no value to the totals. A blank outstanding amount indicates a status or role for which the owner does not provide a balance. The record details link to the owner view for original documents and available payment or reimbursement history.

## Accounting exports

Use **Export vendor bills** to select eligible supplier bills on the current page and run the existing Purchasing archive workflow. Purchasing prepares and audits the export, checks selection and scope again, and lets an authorized operator download the native ZIP. Expense Claims bookkeepers can open **Claim accounting exports** to prepare the next native batch of eligible, unexported claim and reimbursement events. Claims export eligibility is determined by the owner from the workspace’s accounting history.

## API

`GET /finance-inbox/register` uses the caller’s authorized workspace and returns `items`, `sources`, `nextCursor` and `pageTotals`. Use `source` plus `recordId` for an exact owner-scoped lookup. The other filters are `q`, `action`, `status`, `reviewStatus`, `dateField`, `fromDate`, `toDate`, `order`, `pageSize` and `cursor`. `status` accepts `OPEN`, `SETTLED`, `NOT_DUE` or `EXCEPTION`. `dateField` accepts `RECEIVED`, `DOCUMENT` or `DUE`. `order` accepts `NEWEST` or `OLDEST`. Keep the filters, sort and workspace fixed while using a cursor. When a page has zero matches and returns a next cursor, continue to the next page.

The register stores no records or balances of its own. Purchasing and Expenses maintain the authoritative records. A user without access to an owner receives no records from that source. Claim reviewers only receive assignments visible to them and the submitted documents and facts each role can already inspect. Claims do not expose draft corrections or protected reimbursement details to other viewers. Bill payment references and native accounting export state are restricted in the register to Purchasing writers.

Claim reviewer names come from the assigned workspace staff profile for a pending review or from the claim's last recorded reviewer decision for historical entries. The field stays empty when no display name is available.
