# #946 Finance document routing

- [Issue #946](https://github.com/Corely-AI/corely/issues/946) · [Epic #944](https://github.com/Corely-AI/corely/issues/944)
- Branch `946-finance-document-routing` targets `development` after the Finance Inbox merge. [PR #972](https://github.com/Corely-AI/corely/pull/972)
- [Operator workflow, API and recovery](../backend/finance-document-routing.md)

## Local verification

- The Docker API starts on port 3946 with all 38 baseline migrations applied to PostgreSQL 16 on port 6946. The Docker Web server on port 5946 proxies API health to that instance.
- The HTTP integration uses real workspace, tenant app, role, owner, and database checks across mixed and Purchasing-only workspaces. It uses synthetic inbound attachments and a fake object store for intake. It covers conflicting payer evidence, duplicate uploads, failed handoff and concurrent replay, moving a document between owners, protected original links, and correction of existing obligations.
- The Web browser scenarios use synthetic responses and run from the Docker Web server. The desktop scenario begins in the Purchasing inbox, renews the original-document link, searches for a supplier, retains the selection across a new search, and places the document on hold. The phone scenario uploads the same image twice, checks the Expenses-only options and retries a failed company-paid handoff with the same command key.
- Live email gateway delivery, signed links created by the cloud provider, and live AI extraction were outside the local verification. Existing native owner screens still offer extraction when configured.

## UI evidence

- [Desktop payer choice, original and supplier search](946-assets/document-routing-desktop.png) and [desktop held state](946-assets/document-routing-held-desktop.png) at 1280 × 720.
- [Company-paid choice on phone](946-assets/document-routing-phone.png) and [routed company expense on phone](946-assets/document-routing-routed-phone.png) at 390 × 844.
