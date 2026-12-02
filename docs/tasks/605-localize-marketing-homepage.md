# 605 Localize the Corely marketing homepage

## Tracking and outcome

- [Issue #605](https://github.com/Corely-AI/corely/issues/605) follows the homepage release in [#579](https://github.com/Corely-AI/corely/issues/579).
- Branch `605-localize-marketing-homepage` targets `main`, which contains the refreshed production homepage and its share preview and CMS integration. [PR #606](https://github.com/Corely-AI/corely/pull/606) is the implementation handoff.
- Visitors can read the homepage and download its workflow brief in any of the ten Backoffice languages. The homepage retains its English HTML and metadata for visitors without JavaScript and for crawlers.

## Reuse and implementation

The homepage uses the shared Corely locale registry and browser preference logic. Locale catalogs load on demand and translate the existing page and dialog markup. The picker remembers the visitor's choice. The [landing guide](../../apps/landing/README.md#homepage-languages) explains how to update the catalogs and preview a language.

## Verification

| Command or manual check                                                       | Result                                                                                                                                                                                                                       |
| ----------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm install --frozen-lockfile --ignore-scripts --filter @corely/landing...` | Passed in local Docker with Node 22.19 and pnpm 10.26.                                                                                                                                                                       |
| Contracts build and typecheck                                                 | Passed in the same container.                                                                                                                                                                                                |
| Landing production build, typecheck, and lint                                 | Passed. Lint reports the existing non-null assertion in the React entry point.                                                                                                                                               |
| Landing blog permalink suite                                                  | All 12 tests passed.                                                                                                                                                                                                         |
| Changed shared TypeScript lint and formatting                                 | Passed.                                                                                                                                                                                                                      |
| Chromium on the Docker production preview                                     | Verified all ten locales at widths from 320 to 1440 px, keyboard selection, saved language, URL hints, a failed catalog request, and the English page with JavaScript disabled.                                              |
| Homepage interactions                                                         | Verified the localized live filter count, app dialog and focus return, keyboard workflow tabs, translated brief download, and mobile navigation. The share image and direct blog permalink returned HTTP 200 on the preview. |

## UI/UX evidence

- [German desktop homepage at 1440 × 900](605-evidence/corely-homepage-de-desktop.png)
- [Vietnamese mobile menu at 390 × 844](605-evidence/corely-homepage-vi-mobile.png)
- [Russian self-hosting option in the workflow brief](605-evidence/corely-brief-ru-desktop.png). On the Docker preview, the option was verified at 1440 and 390 px and in the downloaded Russian brief.

## Impact and remaining work

The catalog copy was machine-assisted and needs language review before production rollout. No data migrations are required. The scope is the marketing homepage.
