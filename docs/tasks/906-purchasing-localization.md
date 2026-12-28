# 906 Purchasing localization

[Issue #906](https://github.com/Corely-AI/corely/issues/906) tracks the Backoffice fix on `906-purchasing-localization`, based on `development`. [Draft PR #908](https://github.com/Corely-AI/corely/pull/908) contains the implementation and evidence.

The shared catalogs lacked the purchase-order list and create copy. Both purchasing lists referenced a missing total key, the purchase-order row menu referenced a missing receiving action, and Purchasing Copilot referenced missing action keys. Seven locales also fell back to English for much of the existing vendor-bill and supplier-invoice workflow.

The fix uses the shared Purchasing catalogs for all ten supported languages. The order list and form wrap translated controls on narrow screens. The existing receiving action and total label now appear consistently across lists and detail pages.

## Verification

- Catalog check resolved 251 literal Purchasing screen keys with English fallback disabled in all ten locales. It also checked the complete Purchasing sections for key and interpolation-placeholder parity, including the export batch labels.
- Web typecheck and targeted Prettier checks passed.
- Targeted ESLint completed with zero errors and the existing hook dependency warning in the purchase-order form.
- The focused Playwright spec passed on the Docker-hosted Backoffice in English, German, Vietnamese, and French. The run exercises the purchase-order list, create form, keyboard action menu, order detail, and Copilot entry point with synthetic API responses. Eight duplicate project and locale combinations were skipped by design.
- The neighboring vendor-bill import spec passed in English, German, and Vietnamese on the local Vite server.

## Rendered evidence

- [Empty purchase-order list in English at 1440 × 900](906-assets/orders-empty-en-desktop.png)
- [New purchase order in German at 1440 × 900](906-assets/order-create-de-desktop.png)
- [Empty purchase-order list in French at 390 × 844](906-assets/orders-empty-fr-mobile.png)

## Other Backoffice modules checked

The source and catalog audit found these examples of labels that can render as raw keys. The checks cover literal i18next keys in the Backoffice app, shared web package, and shared features. They do not measure coverage for dynamic keys, hardcoded text, or separate client catalogs.

| Area                 | Verified missing keys                                                                           |
| -------------------- | ----------------------------------------------------------------------------------------------- |
| Shared list controls | `list.sortBy` and `list.filterField` are absent in all ten catalogs.                            |
| Tax                  | `tax.navigator.failedToLoad` and `tax.createFiling.form.period` are absent in all ten catalogs. |
| CRM                  | `crm.deals.updateFailed` is absent in all ten catalogs.                                         |
| Invoices             | `invoices.status.cancelReason` and `customers.unknown` are absent in all ten catalogs.          |
| Issues               | `common.bytes` has no translation or plural variants in the shared catalogs.                    |
| Tenant management    | `tenants.confirmActivate` is present only in Vietnamese.                                        |

CRM, Accounting, Invoices, and Expenses also contain strings that fall back to English in one or more additional locales.
