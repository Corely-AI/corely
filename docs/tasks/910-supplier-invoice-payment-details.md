# #910 Supplier invoice payment details

## Tracking and outcome

- [Issue #910](https://github.com/Corely-AI/corely/issues/910) extends the printable vendor bill from [PR #909](https://github.com/Corely-AI/corely/pull/909).
- [Draft PR #911](https://github.com/Corely-AI/corely/pull/911).
- Branch `910-supplier-invoice-payment-details` targets `development` at `bc999417a`.
- The existing approved purchase order request emails a private form link. The supplier can update the billing email for the submission, omit the VAT ID, attach the original, and provide IBAN, local account or other payment instructions.
- The saved bill and its PDF show the supplier submission and payment instructions. The PDF labels supplier-declared amounts and flags discrepancies with recorded bill amounts. The accountant executes payments in their banking workflow.
- The PDF header uses the buyer's workspace company name, email and address.
- The follow-up review hardened the handoff. Voided PDFs omit the payable amount and payment instructions. Supplier submissions stay bound to the originating supplier and purchase order, and a competing submission receives a different result from an exact replay.
- The PDF omits the standalone void label above the bill reference.

## Persistence

The migration adds nullable invitation copy, a vendor bill snapshot and a completion constraint for composed requests. Purchase order locking, request expiry, private Documents storage and the transactional submission audit are reused. Each upload attempt has its own storage prefix. Cleanup checks for a registered original before discarding an attempt. The snapshot is read only in the bill workspace and while the saved bill is linked to the submitting supplier.

The composer uses a dedicated endpoint and versioned outbox event. The buyer can resend a composed invitation whose event failed under an older sender after the current API is restored. The migration ties composed email copy to the confirmed delivery ID and enforces supplier and purchase-order provenance. A submission fingerprint distinguishes the accepted evidence from a competing upload. A delayed outbox job retries cleanup of unregistered upload attempts if immediate cleanup fails or the upload process exits.

## Verification

- Prisma deployed all migrations to a fresh disposable Docker PostgreSQL database. The supplier invoice integration suite passed all five tests using a fake email sender and Documents port.
- The Docker web and API builds passed. The isolated API returned 200 from its health endpoint, 400 for a malformed request and 404 for an unknown token sent as multipart data.
- The deterministic Copilot model now uses the installed AI SDK stream contract. Its regression verifies streamed text and a follow-up tool call using the preceding tool result.
- Full API and web typechecks passed. Ten targeted Copilot tests and five supplier invoice integration tests passed. The integration suite verifies the completion constraint on a fresh Docker PostgreSQL database and isolates storage cleanup across concurrent attempts.
- Nine Chromium checks passed against the Docker web app with mocked API transport. The buyer composer and supplier form were checked in English. PDF rendering was checked in English, German and Vietnamese. The supplier form was checked at 1440 × 900 and 390 × 844. The keyboard activates the composer and PDF export.
- After the company header change, the Docker web build, web typecheck and all three PDF checks passed again. The tests verify the legal name, email and full address in the exported header.
- The Chromium checks cover refreshing a changed supplier email with the edited message intact. After removing the void label, all three PDF checks passed. The English check confirms that voided exports omit the label, the amount due and payment instructions.
- Six supplier invoice integration tests passed on a new Docker PostgreSQL database with the updated migration, covering old sender recovery, overlapping submissions and the supplier binding.
- Four neighboring invoice email integration tests passed on a separate disposable database after the same migration.
- All nine Chromium checks passed in the follow-up run. The public form covered switching links during a pending upload and displaying a competing-submission result. The PDF checks verified the supplier binding and the omission of payment instructions and amount due on a voided bill.
- The new API Docker build started against the migrated database and returned HTTP 401 for an unauthenticated composer send.

## UI evidence

- [Email composer, English desktop](./910-assets/request-composer.png)
- [Refresh action for a changed supplier email, English desktop](./910-assets/request-stale-recipient.png)
- [Supplier form, English desktop](./910-assets/supplier-form-desktop.png)
- [Supplier form, English mobile](./910-assets/supplier-form-mobile.png)
- [Vendor bill PDF, English A4](./910-assets/pdf-preview.png)
- [Voided vendor bill PDF, English A4](./910-assets/void-pdf-preview.png)
- [Supplier-bound draft, English desktop](./910-assets/supplier-binding.png)
