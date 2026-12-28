# #910 Supplier invoice payment details

## Tracking and outcome

- [Issue #910](https://github.com/Corely-AI/corely/issues/910) extends the printable vendor bill from [PR #909](https://github.com/Corely-AI/corely/pull/909).
- [Draft PR #911](https://github.com/Corely-AI/corely/pull/911).
- Branch `910-supplier-invoice-payment-details` targets `development` at `bc999417a`.
- The existing approved purchase order request emails a private form link. The supplier can update the billing email for the submission, omit the VAT ID, attach the original, and provide IBAN, local account or other payment instructions.
- The saved bill and its PDF show the supplier submission and payment instructions. The PDF labels supplier-declared amounts and flags discrepancies with recorded bill amounts. The accountant executes payments in their banking workflow.
- The PDF header uses the buyer's workspace company name, email and address.

## Persistence

The migration adds nullable invitation copy and a vendor bill snapshot. Purchase order locking, request expiry, private Documents storage and the transactional submission audit are reused. The snapshot is read only in the bill workspace and while the saved bill is linked to the submitting supplier.

## Verification

- Prisma deployed all migrations to a fresh disposable Docker PostgreSQL database. The supplier invoice integration suite passed all five tests using a fake email sender and Documents port.
- The Docker web and API builds passed. The isolated API returned 200 from its health endpoint, 400 for a malformed request and 404 for an unknown token sent as multipart data.
- Web typecheck, architecture check and scoped formatting passed. Scoped ESLint reported no errors. The full API typecheck reports an unresolved `@ai-sdk/provider` import in the unrelated deterministic model registry.
- Nine Chromium checks passed against the Docker web app with mocked API transport. The buyer composer and supplier form were checked in English. PDF rendering was checked in English, German and Vietnamese. The supplier form was checked at 1440 × 900 and 390 × 844. The keyboard activates the composer and PDF export.
- After the company header change, the Docker web build, web typecheck and all three PDF checks passed again. The tests verify the legal name, email and full address in the exported header.

## UI evidence

- [Email composer, English desktop](./910-assets/request-composer.png)
- [Supplier form, English desktop](./910-assets/supplier-form-desktop.png)
- [Supplier form, English mobile](./910-assets/supplier-form-mobile.png)
- [Vendor bill PDF, English A4](./910-assets/pdf-preview.png)
