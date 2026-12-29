# 891 · Blog HTML and landing index coverage

[Issue #891](https://github.com/Corely-AI/corely/issues/891).
Branch `891-landing-blog-and-indexing` targets `development` and follows
[#896](https://github.com/Corely-AI/corely/pull/896).

## Decisions

- Render the blog in the landing project at request time using the existing published-only
  CMS endpoints. Editors can publish without a landing rebuild. Use the same React components
  for the server response and browser navigation.
- Treat German and Vietnamese, the two locales named in the issue, as the approved
  coaching routes. The optional localized homepage and the other coaching languages keep
  their browser language controls.
- Use “Corely is a workspace for running your business with connected apps.” for the site
  description, with `hi@corely.one` as the published organization contact. Preserve the
  separately configured contact in the unindexed monthly Office preview.
- Point the docs links at the verified Mintlify root and redirect `/docs` to it.

## Verification

The default and monthly Office builds completed. Landing lint, typecheck,
`check:seo` and the architecture check passed. All 63 landing Playwright tests passed with both preview modes.
The 25 SEO and runtime tests include published
HTML and share metadata, crawlable pagination, unpublishing, missing articles, CMS outages,
and the sitemap. The no-script local HTTP checks returned 200 for the blog, the Vietnamese
article, both coaching pages and the sitemap, 404 for a missing article, and 308 for `/docs`.

Chromium verified the blog and article with JavaScript disabled, article navigation after
hydration, the German and Vietnamese coaching layouts, and keyboard language navigation.

| Evidence                                                           | Viewport   |
| ------------------------------------------------------------------ | ---------- |
| [Blog HTML](891-indexing-assets/blog-desktop.jpg)                  | 1366 × 768 |
| [Vietnamese article HTML](891-indexing-assets/article-phone.jpg)   | 390 × 844  |
| [German coaching](891-indexing-assets/coaching-de-phone.jpg)       | 390 × 844  |
| [Vietnamese coaching](891-indexing-assets/coaching-vi-desktop.jpg) | 1366 × 768 |

Staged Vercel and production checks, external Schema.org validation, and Search Console
or Bing submissions remain release or owner work. The optional `llms.txt` stays out of
this change.
