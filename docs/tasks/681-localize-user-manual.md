# 681 Localize the Corely user manual

[Issue #681](https://github.com/Corely-AI/corely/issues/681) uses [PR #680](https://github.com/Corely-AI/corely/pull/680) as its temporary base for the Accounting content. The manual has 14 pages in each of the app’s ten languages. Every locale has onboarding, navigation, app workflows, troubleshooting, Accounting and cash management. The cash guides previously available only in Vietnamese are now part of each navigation tree.

The Backoffice Docs link uses Corely’s shared locale resolution and retains the current Accounting action’s guide link. European Portuguese uses the app’s `pt-PT` locale and Mintlify’s `/pt` route. Shared guide images have translated alt text and disclose the language shown when it differs from the text. The existing Vietnamese sample PDF remains linked from the Vietnamese guide home.

## Verification

- `pnpm docs:locales:check` verified matching locale and navigation coverage, page metadata, and internal page and asset paths for 140 pages.
- The local Mintlify preview rendered all 140 localized page headings and their same-language links. The preview served 27 distinct local image and PDF assets.
- Chromium confirmed the ten-language picker at 1440 × 1000, switched to European Portuguese, and rendered its cash sale guide at 390 × 844. [Desktop picker](681-assets/manual-language-picker.png) · [Portuguese cash guide on mobile](681-assets/portuguese-cash-guide-mobile.png)
- The actual Backoffice showed the localized destination in Accounting and Expenses for European Portuguese and Polish. The routing matrix covered all ten app locales, region variants, and English fallback. The Backoffice TypeScript check passed.
