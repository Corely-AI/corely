# #844 Deals board default

## Tracking and outcome

[Issue #844](https://github.com/Corely-AI/corely/issues/844) is part of [#838](https://github.com/Corely-AI/corely/issues/838). [PR #858](https://github.com/Corely-AI/corely/pull/858) targets `development` from `844-deals-board-default`.

The Deals route opens Board by default. Picking a view saves it within the current user and workspace on that browser. Explicit view parameters take precedence, and legacy table query links still open List. Dashboard pipeline links open Board for the selected pipeline. The selected view and route parameters follow users between the pipeline, detail and create screens.

`DealPipelineService` uses configured named stages, legacy saved stages or the built-in contract defaults. The first built-in stage reads Discovery and keeps its ID `lead`.

## Verification

| Check                                                    | Result                                                                                                                                                                                                                                   |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CRM feature Vitest suites                                | 44 existing tests and 4 new preference tests passed, including retention through sign-out cleanup.                                                                                                                                       |
| PostgreSQL multiple-pipelines suite                      | 6 passed, including the built-in label and saved legacy stage.                                                                                                                                                                           |
| Web-features typecheck, API build and architecture check | Passed.                                                                                                                                                                                                                                  |
| Signed-in Chromium E2E                                   | Passed fresh Board, explicit List and Board, keyboard/touch, remembered List, Dashboard entry, detail return, create navigation and browser back. Used a host Vite frontend with the current API build and a disposable Docker database. |

The Discovery label is present in all ten supported web catalogs. Chromium verified it on the board in English, German, Spanish and Vietnamese, and in the German dashboard filter and stage summary.

## UI/UX evidence

- [Desktop, 1440 × 900](./844-assets/deals-board-desktop.png)
- [Phone, 390 × 844](./844-assets/deals-board-phone.png)
- [Phone in German](./844-assets/deals-board-phone-de.png)
- [Phone in Vietnamese](./844-assets/deals-board-phone-vi.png)
- [German dashboard stage summary, 1440 × 900](./844-assets/deals-dashboard-discovery-de.png)
