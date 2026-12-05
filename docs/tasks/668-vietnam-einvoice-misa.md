# 668 MISA meInvoice sandbox integration

[Issue #668](https://github.com/Corely-AI/corely/issues/668) follows [Vietnamese VAT #667](https://github.com/Corely-AI/corely/issues/667) in the [Vietnamese accounting pilot #663](https://github.com/Corely-AI/corely/issues/663). Branch `668-vietnam-einvoice-misa` uses `667-vietnam-vat` as its temporary base. The intended integration target is `development`.

## Activate the sandbox

1. Use a disposable workspace for a Vietnamese company with a confirmed taxpayer code and an approved VND VAT profile. Use the MISA sandbox tenant’s credentials and template series.
2. Set `MISA_EINVOICE_SANDBOX_TENANT_ID`, `MISA_EINVOICE_SANDBOX_WORKSPACE_ID`, `MISA_EINVOICE_SANDBOX_TAX_CODE`, and a sandbox `MISA_EINVOICE_SANDBOX_TOKEN` through the server environment and secret store. The scope and taxpayer code must match the verified workspace. The adapter uses the MISA sandbox HTTPS origin.
3. If the sandbox integration can forward a notification, configure a distinct `MISA_EINVOICE_SANDBOX_CALLBACK_SECRET` of at least 32 characters. The notification endpoint accepts an authenticated `RefID` and requests a fresh provider lookup. The integration does not treat the callback body as authority evidence. Validate the notification delivery and authentication arrangement with MISA during sandbox commissioning.
4. An Accounting setup manager selects the confirmed, authority-coded VAT invoice series and enables submission in the Accounting dashboard. The provider issues its own electronic invoice number. Corely retains its internal invoice number.

The provider handles HSM signing and the authority request. The pilot covers domestic business-to-business service invoices with the November–December 2026 VAT rules. It requires the reviewed issue date to match the Vietnam local date at submission, the verified seller and buyer identities, and the locked amounts in whole đồng. For a replacement, review the saved correction relationship and retain the evidence reference for the buyer agreement. A replacement requires the original authority-coded XML and provider invoice number. The provider template, issuance timing and document handling are subject to acceptance under the specified framework. [MISA HSM publication](https://doc.meinvoice.vn/itg/Doc/publish/SignType2.html) · [Decree 254/2026/NĐ-CP](https://vanban.chinhphu.vn/?docid=218689&pageid=27160) · [Circular 91/2026/TT-BTC](https://vanban.chinhphu.vn/?classid=1&docid=219006&orggroupid=4&pageid=27160)

## Submit, reconcile and pause

1. An authorized issuer reviews the internal invoice, selects the payment method and records confirmation. The review binds the invoice revision, VAT snapshot and series. Submit queues a background operation with the original stable `RefID`.
2. Check progress on the invoice. After a timeout, first reconcile. A later coded response updates the same electronic document. An issuer can authorize one retry for an unseen request, after a one-minute wait and a fresh provider lookup. The retry uses the same `RefID` and requires the original Vietnam local issue date. Avoid sending a new invoice to work around an uncertain result.
3. Use **Download original XML** after capture. The private Documents record keeps the provider XML and the application verifies its SHA-256 digest and byte length on download. The digest covers storage integrity. HSM signature validation and authority identification are part of the live sandbox acceptance.
4. Turn off new submissions in Accounting to pause issuance. Work already sent to MISA can still be reconciled using the scoped credentials. Existing accepted records and archived XML remain available. Retain the sandbox token while reconciling outstanding work, then remove the configuration if needed.

If the invoice or series changes before submission, an authorized issuer can review the new details on the original issue date. The new confirmation keeps the same provider reference. Records already queued for submission keep their confirmed details.

A queued submission that never reached MISA can be resumed after enabling submissions again. Once a provider attempt is recorded, ordinary cancellation is blocked while the outcome is unresolved or accepted. Resolve the outcome first. For an accepted, unsettled invoice with the archived XML available, an issuer who can also cancel invoices can select **Prepare replacement**. Enter the accounting reversal date and reason. Corely records the decision and cancels the internal invoice so you can create its correction draft. The accepted MISA record and original XML remain available. A replacement must have its issued Corely invoice number. The database enforces at most one active numbered correction per original. If MISA rejects a replacement and returns no authority number or signed XML, an authorized issuer can select **Recover rejected replacement**. Corely retains the rejected invoice and its accounting reversal, then lets the issuer create a new correction for the original invoice.

Before removing or changing sandbox credentials or scope, finish reconciliation and capture the accepted XML. Prepare any needed replacements while the verified sandbox credentials are available and submissions are enabled. If a replacement is needed later, restore the verified credentials and enable submissions before preparing it. Recovery builds serving retained XML must keep the Documents restriction for the Vietnamese archive so generic tenant-level downloads cannot bypass the invoice’s workspace and legal-entity checks.

[RefID and replacement fields](https://doc.meinvoice.vn/itg/Doc/Info/InvoiceData.html) · [Provider status lookup](https://doc.meinvoice.vn/itg/Doc/GetStatusInvoice.html) · [XML retrieval](https://doc.meinvoice.vn/itg/Doc/DowloadInvoice.html)

## Verification

- Seven API cases passed across `misa-vietnamese-einvoice-provider.adapter.spec.ts`, `vietnamese-einvoice-worker.service.spec.ts` and `vietnamese-einvoice-workflow.int.test.ts`. The wire tests used a local HTTP server. The worker tests covered authority acceptance after a timeout, duplicate notifications, a bounded retry with the same `RefID`, rejection, pause, and preservation of the original XML after replacement.
- The PostgreSQL case ran against a dedicated local `corely_vietnam_einvoice_test` database with `VIETNAMESE_EINVOICE_TEST_DATABASE_URL` set. It checked the workspace and legal entity, refused a stale review, then exercised two concurrent confirmations and submissions with one review audit event and one outbox job. The stacked Prisma migrations deployed into the dedicated database. The e-invoice workflow uses the existing extension storage and Documents schema.
- The API bundle, API typecheck and Backoffice web typecheck passed. The local Nest application started against the dedicated database. The health route returned 200. Unauthenticated settings and XML requests returned 401, and an unauthenticated callback returned 403.
- Live MISA credentials were unavailable. The sandbox acceptance covering electronic signing, provider and authority acceptance, callback delivery, and the replacement template remains open. This branch targets the sandbox.

## Browser evidence

Chromium used Vietnamese copy and the `Asia/Ho_Chi_Minh` time zone at 1440 × 980 and 390 × 844. The real Invoice and Backoffice routes used synthetic, workspace-scoped HTTP responses.

- The issuer confirmed the payment method and invoice details before submission. The review carried the same fingerprint and displayed the exact 2,700,000,001 VND total. [Review](668-assets/e-invoice-review-desktop.png)
- On desktop, a series change invalidated the previous review. The card explained the change and hid the submit action until the issuer confirmed the new review. The PostgreSQL regression verified the same `RefID` and a single outbox job after concurrent retries. [Repeat review after a change](668-assets/e-invoice-stale-review-desktop.png)
- The issued invoice stayed pending during the first lookup. The retry used the existing submission through reconciliation. [Submitted](668-assets/e-invoice-submitted-desktop.png)
- Acceptance displayed the authority and provider references plus the XML digest. The downloaded file matched the synthetic original bytes. [Accepted](668-assets/e-invoice-accepted-desktop.png)
- The narrow viewport showed the recorded rejection and its provider code. An invoice reader saw a read-only status. [Rejected on mobile](668-assets/e-invoice-rejected-mobile.png)
- The issuer entered the reversal date and reason to prepare an accepted invoice for replacement. The original XML remained available after preparation. [Prepare replacement](668-assets/e-invoice-prepare-replacement-desktop.png)
- The original retained its XML download, showed its replaced status and linked to the accepted replacement. The replacement linked back to the original. [Replaced](668-assets/e-invoice-replaced-desktop.png)
- The Accounting setup manager set the company’s sandbox series and paused submissions. An accounting reader saw the standard dashboard. [Provider settings](668-assets/e-invoice-provider-settings-desktop.png)
