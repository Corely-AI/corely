# #773 — Coaching use case on the landing site

## Tracking and outcome

- [Issue #773](https://github.com/Corely-AI/corely/issues/773). Branch `773-coaching-landing`, based on `development` at `c35bb5674`.
- Introduce the coaching use case at `/coaching`, add a "Coaching" menu entry, turn the homepage hero into a three-slide slider (connected apps, coaching, CRM) and support all ten Corely locales.
- No API, signup, availability or deployment change. The page uses an early-access mailto because the public paid-booking route is still disabled by default.

## Reuse and implementation

The owner is `apps/landing`. The page follows the CRM introduction (#656): React route, shared marketing shell, SEO helper, `coaching.html` metadata entry, Vite and Vercel routing, sitemap and SEO test.

1. Copy describes only behavior in `coaching-engagements` (#698–#705, #716): Stripe checkout, invoice and Corely Sign agreement, confirmation only after signing with release and refund otherwise, preparation at a configurable lead time, meeting link after preparation, debrief after a configurable delay, a coach-scoped CRM record and the client PDF bundle.
2. Requested but unbuilt capabilities are labelled "Not available yet": multi-session programmes, client-facing AI over their own documents and community translations.
3. The coaching preview is illustrative markup, not a product screenshot. Existing coaching fixture screenshots were too sparse for marketing use.
4. Copy lives in `src/modules/coaching/copy/{locale}.ts` behind one `CoachingCopy` type. English is bundled; other locales load on demand. The page uses `?lang=`, then the saved homepage language (`loadFocusedLocale`), then the browser language. Its picker saves the choice for the homepage too.
5. The homepage gains a "Coaching" link in the desktop, mobile and footer navigation. The shared secondary-page navigation and footer also link to `/coaching`; that shell remains English.
6. The homepage hero is a slider. Slide 1 is the existing hero and keeps the page's only `h1`. Slide 2 (coaching) and slide 3 (CRM) use real app screens with example data, cropped from the CRM coaching history (#702), the client preparation form (#703) and the CRM pipeline capture (#656). They are served as WebP from `assets/public/hero/`.
7. Slides share one grid cell, so switching never moves the page. Inactive slides are `inert` and hidden from assistive technology. Labelled slide buttons show progress; the active button's progress animation is the 7-second autoplay timer. Hover and focus pause it, choosing a slide stops autoplay, a pause/play button is available, and reduced motion disables autoplay. Without JavaScript only the first slide shows. All new strings are in the nine homepage catalogs.

## Verification

Fresh checks on 2026-12-19 in an isolated worktree containing only this change:

| Check                                     | Result and limits                                                                                                                                                                                                                                                                                                                 |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm --filter @corely/landing typecheck` | Passed after building `@corely/contracts`.                                                                                                                                                                                                                                                                                        |
| `pnpm --filter @corely/landing lint`      | Passed, with the pre-existing non-null assertion warning in unchanged `src/main.tsx`.                                                                                                                                                                                                                                             |
| `pnpm --filter @corely/landing build`     | Passed; `dist/coaching.html` emitted.                                                                                                                                                                                                                                                                                             |
| `pnpm --filter @corely/landing check:seo` | 13 passed, including `/coaching` canonical metadata and sitemap entry.                                                                                                                                                                                                                                                            |
| Prettier on changed files                 | Passed.                                                                                                                                                                                                                                                                                                                           |
| Browser checks against `vite preview`     | Chromium at 375/390, 768, 1024 and 1440 px: no horizontal overflow on the homepage or `/coaching`.                                                                                                                                                                                                                                |
| Hero slider (Playwright script, Chromium) | Autoplay advanced and wrapped; hover and focus on a slide and the pause button held it for 8 s; Play resumed with the button still focused (mouse and touch); keyboard selection worked; inactive slides inert; reduced motion kept slide 1 with no pause button; every slide at 320, 390, 768, 1024 and 1440 px had no overflow. |
| Language checks                           | German homepage and slider labels → German page; picker switch to English; `?lang=ru`, `vi`, `fr`.                                                                                                                                                                                                                                |

Not run: Playwright E2E specs, Firefox/WebKit, physical devices and hosted Vercel routing. The nine translations were machine-authored and need native review before release.

## UI/UX evidence

Anonymous visitor, Chromium, reduced motion:

- Homepage slider at 1440 px: [connected apps](773-assets/home-slider-apps-desktop.png), [coaching](773-assets/home-slider-coaching-desktop.png), [CRM](773-assets/home-slider-crm-desktop.png)
- Homepage slider at 390 px: [connected apps](773-assets/home-slider-apps-phone.png), [coaching](773-assets/home-slider-coaching-phone.png), [CRM](773-assets/home-slider-crm-phone.png)
- [Coaching page, English, full page at 1440 px](773-assets/coaching-desktop-en.png)
- [Coaching page, German, 1440 × 900](773-assets/coaching-desktop-de.png)
- [Coaching page, Vietnamese, full page at 390 px](773-assets/coaching-phone-vi.png)
- [Coaching FAQ expanded, French, 390 × 844](773-assets/coaching-phone-faq-fr.png)

Static marketing content: no loading, empty, denied-access or provider-error states.

## Impact and rollback

No migration, credentials or dependency change. Roll back by reverting the ticket commits.

To hide only the coaching page, removing its Vercel rewrite is not enough: the catch-all rewrite serves the React shell, which still routes `/coaching`. Also remove the `/coaching` route from `src/app/router/index.tsx`, its Vite entry and static route, the sitemap and SEO-test entries, the coaching links in the homepage menu, mobile menu and footer, the shared `primaryNav` and `footerNav` entries, and the coaching hero slide with its slide button.
