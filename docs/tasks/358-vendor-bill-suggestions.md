# 358 Review supplier invoice suggestions

[Issue #358](https://github.com/Corely-AI/corely/issues/358) ·
[Bills #296](https://github.com/Corely-AI/corely/issues/296)

`358-vendor-bill-suggestions` targets `357-vendor-bill-intake` temporarily. Retarget
to `development` after #357 integrates and rerun checks. #326 is complete.

## Reuse and scope

Purchasing reads the private original through the Documents port. The shared AI SDK,
prompt registry, and Copilot entitlement support optional PDF and image extraction.
UBL Invoice and CII header fields are read locally. Comparisons use the active
workspace's visible bills and any linked purchase order. The edited supplier,
invoice number, currency and line amounts are compared together before saving.
See [review suggestions](../backend/incoming-invoice-email.md#review-suggestions).

## Verification

- The targeted Vitest suites passed seven tests for XML validation, conflicting evidence, untrusted
  text, cross-workspace denial, optional AI, provider messages with no tools, and
  duplicate and purchase-order comparisons using saved and edited bill details.
- API and Backoffice type checks and `pnpm arch:check` passed.
- The focused Chromium test passed in English and German at 1440 × 900 and Vietnamese
  at 390 × 844. It checks that one reviewed value reaches the form without saving,
  the edited supplier goes to the comparison API, the possible duplicate is
  visible, and editing again clears the old result. The browser test uses a
  synthetic API.

## UI review

[German review, desktop](358-assets/suggestions-de.png) ·
[Vietnamese review, phone](358-assets/suggestions-vi.png)

## Limits

No live AI provider or recipient data was used. Extraction accuracy depends on the
original and provider. Purchase-order comparison is limited to linked orders and
header totals. It does not reconcile delivery quantities or running billed totals.
