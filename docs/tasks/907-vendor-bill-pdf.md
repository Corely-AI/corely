# #907 Export an individual vendor bill as PDF

- [Issue #907](https://github.com/Corely-AI/corely/issues/907) targets `development`
  from `907-vendor-bill-pdf`. [Draft PR #909](https://github.com/Corely-AI/corely/pull/909).
- **Export PDF** on a saved vendor bill opens a print layout for the browser's
  **Save as PDF** option. It includes the bill status, supplier, dates, lines,
  amounts and saved notes. Existing bill read authorization applies.
- The detail read resolves the supplier name through Purchasing's existing
  supplier port. The print layout uses the bill's saved currency and amount scale.
  No schema change or deployment was performed.

## Verification

- The Docker web build and the web typecheck passed.
- The focused Playwright spec passed on the Docker web app in English, German and
  Vietnamese using a synthetic, route-mocked bill. Keyboard activation called
  the browser print action. Chromium exported all three print layouts. Extracted
  PDF text confirmed the bill number, supplier and saved notes. The unsaved
  edit was absent, and the Vietnamese PDF showed the whole-dong value.
- Scoped ESLint reported no errors and flagged the existing non-null assertion
  in the detail use case. Prettier and the diff whitespace check passed.
- After resolving workspace build dependencies, the full API typecheck reports
  two missing AI SDK type exports in the deterministic model registry. No live
  bill was accessed for validation.

## UI evidence

Synthetic draft bill with an editable Purchasing role.

- [Desktop, English, 1440 × 900](907-assets/bill-detail-desktop.png)
- [Mobile, Vietnamese, 390 × 844](907-assets/bill-detail-mobile.png)
- [Rendered PDF, English, A4](907-assets/pdf-preview.png)
