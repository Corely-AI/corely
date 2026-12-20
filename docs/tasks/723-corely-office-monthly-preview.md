# Corely Office monthly offer preview

## Tracking and outcome

- Follow-up to [issue #723](https://github.com/Corely-AI/corely/issues/723) and its [landing implementation](723-corely-office-landing.md).
- Branch `723-corely-office-monthly-preview` targets `development` at `7c335f501`.
- The local `office-preview` build shows monthly bookkeeping from €49 throughout Germany in Vietnamese, German and English. It puts direct inquiry links and the price on the first screen, illustrates the bookkeeping and handover, and quotes shop takeovers separately.
- The default build presents the quote-only Berlin paperwork pilot with `hi@corely.one`. The local monthly preview uses `ha@corely.one`. The [landing runbook](../../apps/landing/README.md#corely-office-service-pages) covers the preview and release prerequisites and the [two-server test setup](../../apps/landing/README.md#test-both-office-builds-locally).

## Verification

The pilot inbox regression check failed in all three languages before the fix. Each variant now checks the email links, copyable address and structured data in all three locales.

| Check                                                              | Result                                                                                                                                                                                                      |
| ------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Landing typecheck and lint                                         | Passed. Lint reports the existing non-null assertion warning in `apps/landing/src/main.tsx`.                                                                                                                |
| Default and `office-preview` Vite builds                           | Passed. The preview has its own ignored output directory and Office share images.                                                                                                                           |
| Landing `check:seo`                                                | 13 passed against the default build.                                                                                                                                                                        |
| `playwright.landing.config.ts`, `landing-corely-office.spec.ts`    | 22 passed against the pilot and monthly builds served read-only in a local Node 22 Docker container.                                                                                                        |
| `playwright.landing-analytics.config.ts`, `office-posthog.spec.ts` | 14 passed against the instrumented preview served in the same container. Playwright intercepted PostHog traffic with synthetic data.                                                                        |
| Rendered review                                                    | Chromium at 320, 390, 768 and 1366px and a 200% zoom-equivalent viewport. Checked visible contact actions, keyboard focus, JavaScript-disabled disclosures, email copy and fallback, and consent placement. |

## UI/UX evidence

Anonymous visit to `/vi/corely-office` in the local Docker preview.

- [Mobile, 390 × 844](723-monthly-preview-assets/office-vi-mobile.png)
- [Desktop, 1366 × 768](723-monthly-preview-assets/office-vi-desktop.png)

## Release status

Local preview only. Publication depends on provider authority, the package and VAT terms, nationwide availability in practice, the document and handover workflow, and monitoring of both inquiry channels.

## Vietnamese video follow-up

The monthly preview at `/vi/corely-office` plays the 1:34 Corely Office clip from Vercel Blob. Muted playback starts when most of the picture and the caption area are in view. Viewers can pause, turn on sound, or play with reduced motion enabled. The standard build retains the Berlin pilot, so the nationwide film is scoped to the Vietnamese monthly preview.

Chromium played the public MP4 at 320, 390, 768 and 1366 px. The Office suite passed 24 checks across both builds, including manual playback with reduced motion, media failure fallback and locale isolation. Landing typecheck and lint passed, with one pre-existing lint warning, and all 13 SEO checks passed. iPhone Safari and the Facebook in-app browser were outside this verification run.

[Desktop playback](723-monthly-preview-assets/office-video-desktop.jpg) · [Mobile playback](723-monthly-preview-assets/office-video-mobile.jpg)

## Homepage slide and menu follow-up

Corely Office is the second homepage slide, between Connected apps and Coaching. The slide uses a still of chị Mai and links to the localized service detail page. Both homepage menus and the footer also link to Corely Office. The standalone announcement was removed. The standard build describes paperwork support while the monthly preview uses the existing starting price and bookkeeping copy. The consented hero impression now requires the Office slide to be active.

The standard and monthly builds passed. Landing typecheck passed and lint retained the existing warning in `src/main.tsx`. All 13 SEO checks, 28 Office and CRM browser tests, and 14 synthetic Office analytics tests passed. In Chromium, the second slide auto-advanced, followed its Vietnamese link, and played the public MP4 muted on the detail page. The homepage made no video request. The header and slide were checked at 320, 390, 1061, 1151 and 1366 px.

[Desktop slide](723-monthly-preview-assets/office-home-slide-1366.jpg) · [Mobile slide](723-monthly-preview-assets/office-home-slide-390.jpg) · [Mobile menu](723-monthly-preview-assets/office-home-menu-mobile.jpg)
