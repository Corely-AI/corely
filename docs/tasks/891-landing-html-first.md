# #891 Serve public landing pages as HTML

[Issue #891](https://github.com/Corely-AI/corely/issues/891) has seven slices. This change delivers slices 1 and 3, slice 2 without the docs links, and the Bing and Search Console runbook steps. How it works is in the [landing README](../../apps/landing/README.md#react-pages).

## What is left

| Slice                                    | Waits for                                                  |
| ---------------------------------------- | ---------------------------------------------------------- |
| 2. Docs links and the `/docs` rewrite    | Whether `docs.corely.one` returns or the links change      |
| 4. Blog HTML, blog sitemap and 404 slugs | How posts are rendered: per request, or rebuild on publish |
| 5. Language URLs                         | Which languages have had native review                     |
| 6. One description and structured data   | The approved one-line description                          |
| 7. `llms.txt`                            | Optional, last                                             |

On 26 December 2026 `docs.corely.one` and `https://corely-96b9fe9c.mintlify.dev/docs` returned 404, while `https://corely-96b9fe9c.mintlify.dev/` returned 200. The Backoffice Docs link also uses `docs.corely.one`, so restoring the host fixes both.

## Decisions

- The empty `rss.xml` is removed and returns 404. Slice 4 can add a real feed.
- Pages that use the 512 px logo as share image declare a `summary` card. In the browser they previously claimed a large image.
- The mobile browser colour of the former shared shell now matches the homepage (`#0f172a`).
- The copyright year in the HTML is the year of the build.

## Verification

Local production builds, 26 December 2026:

| Check                                                    | Result                                         |
| -------------------------------------------------------- | ---------------------------------------------- |
| `lint`, `typecheck`, `build`, `check:seo`                | Pass, 22 SEO checks                            |
| Landing unit tests                                       | 21 pass                                        |
| Landing Playwright suite                                 | 54 pass; the 9 skipped need the Office preview |
| Office suite with the monthly preview                    | 24 pass, none skipped                          |
| Analytics suite with the synthetic PostHog build         | 30 pass                                        |
| Old and new build, 10 URLs at 390×844 and 1366×768       | Full-page screenshots identical in every pixel |
| React hydration in the development and production builds | No mismatch, also with `?lang=`                |
| `vercel.json` through Vercel's `@vercel/routing-utils`   | Known, alias, proxy and unknown paths resolve  |

The first HTML response, without JavaScript:

| Path                                                                                | Status | `h1` |
| ----------------------------------------------------------------------------------- | ------ | ---- |
| `/crm`, `/coaching`, `/freelancer`, `/company`, `/developers`, `/privacy`, `/terms` | 200    | 1    |
| `/this-page-does-not-exist`, `/llms.txt`, `/.well-known/ard.json`                   | 404    | 1    |
| `/crm/`, `/crm.html`                                                                | 308    | –    |
| `/blog`, `/blog/not-a-real-post`                                                    | 200    | 0    |

Not checked: a staged Vercel deployment and production. Verify every known route on the staged deployment before promotion, as [#756](756-landing-vercel-routing.md) describes.

## Before and after

- [Desktop, 1366×768](./891-assets/before-after-1366.png)
- [Phone, 390×844](./891-assets/before-after-390.png)
