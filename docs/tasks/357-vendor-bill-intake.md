# 357 Capture supplier invoice originals

[Issue #357](https://github.com/Corely-AI/corely/issues/357) ·
[Bills epic #296](https://github.com/Corely-AI/corely/issues/296) ·
[Bounded implementation decision](../products/corely/p2-promotion-criteria.md#ep-bills--296)

`357-vendor-bill-intake` targets `development`. Prerequisites [#298](https://github.com/Corely-AI/corely/issues/298)
and [#302](https://github.com/Corely-AI/corely/issues/302) are complete. Existing [forwarding](509-incoming-invoice-email.md)
and [purchase-order intake](603-supplier-invoice-requests.md) remain available.

## Purchasing and Documents

Purchasing owns the vendor bill, lines, supplier selection, review and totals. Party owns the
supplier identity. The authenticated file upload reuses Documents storage and the workspace-scoped
draft used by forwarded invoices. The upload returns the same draft for identical bytes in the same
workspace and registers its private original and audit record in the bill transaction. The existing
draft form records the supplier, bill number, dates, currency and lines. A draft can be corrected
before approval, with invoice identifiers and totals in the audit history.

Upload and replay require Purchasing read and write access. The upload checks PDF
structure and decodes JPEG and PNG originals before creating the draft.

The [intake guide](../backend/incoming-invoice-email.md) describes the supported file types and limits.
Structured support covers UTF-8 UBL Invoice and CII XML originals. Extraction, approval routing and
the accountant handoff are tracked by #358, #359 and #360. This change requires no migration.

## Verification

- Applied all 31 checked-in migrations to a fresh PostgreSQL 17 Docker database.
- Ran `vitest run src/modules/purchasing/__tests__/invoice-email.int.test.ts` from `services/api`
  with `INVOICE_EMAIL_TEST_DATABASE_URL` pointed at that database. Both tests passed. They cover
  email retry and draft approval, malformed uploads, duplicate upload concurrency, private original
  registration, workspace isolation and audited draft edits. Object storage uses the existing fake.
- The review follow-up reran intake on disposable PostgreSQL and added three
  checks for complete and truncated PDF, JPEG and PNG originals. All five tests passed.
- API and Backoffice type checks and `pnpm arch:check` passed. Scoped ESLint reported no errors.
- The Docker API image built successfully. For the smoke test, installed the existing locked
  `@corely/storage` dependencies in the disposable container because the base Dockerfile omits
  that workspace manifest during installation. API health returned 200. Unauthenticated upload
  and original download returned 401. Live object storage was not exercised.
- `playwright.focused-ux.config.ts vendor-bill-import.spec.ts` passed in Chromium for English,
  German and Vietnamese. The browser fixture checks keyboard opening, unavailable submit before
  selection, invalid-file recovery, the workspace header and navigation to the resulting draft.
  It uses a synthetic API.

## UI review

Purchasing workspace with bill write access. Inspected the rendered dialog and original file card.

- [Upload dialog, German, 1440 × 900](357-assets/upload-de.png)
- [New review draft, Vietnamese, 390 × 844](357-assets/draft-vi.png)
