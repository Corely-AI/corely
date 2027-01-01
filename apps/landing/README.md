# Corely Landing App

A Vite marketing site for Corely. Public pages serve complete HTML before JavaScript runs. The homepage and Fieldnotes guides are static HTML. The build renders the other marketing and legal routes, and the blog renders from the public CMS at request time.

## React pages

`/crm`, `/coaching`, `/freelancer`, `/company`, `/developers`, `/privacy`, `/terms` and the 404 page are React components. The `prerender-react-pages` Vite plugin renders them through `src/entry-server.tsx`, in development and in the build, and `src/main.tsx` hydrates the result. The HTML files in the app root are placeholders.

- Edit titles, descriptions, canonical paths, share images and `noIndex` in `src/shared/seo/pages.ts`. The HTML and the browser read the same entry.
- The first render has to match the HTML. Use `useHydrated()` for content that depends on the query string, saved choices or browser language. Avoid `window` and `document` during render.
- To add a page, add its route, its `pages.ts` entry, a placeholder file listed in `reactPages` in `vite.config.ts`, its rewrite and aliases in `vercel.json`, and its path in `scripts/check-seo.test.mjs`. Add indexable pages to the sitemap.
- `/blog` and `/blog/:slug` render published CMS content at request time. Unknown articles return 404.

## CRM introduction

`/crm` introduces the CRM workflows with real screenshots from a synthetic local workspace. The page uses the shared marketing shell and request-access email flow. It is English, like the existing secondary marketing pages; homepage discovery text is included in all existing homepage locale catalogs.

Edit `src/modules/crm/screens/crm-page.tsx` for visible copy and `src/shared/seo/pages.ts` for metadata. The screenshot assets live under `assets/public/crm/` and are served at `/crm/*.png`, outside the existing `/assets` proxy. See the [implementation and visual evidence](../../docs/tasks/656-crm-website-introduction.md).

## Coaching introduction

`/coaching` presents the paid coaching workflow from the `coaching-engagements` module. The homepage links to it from the menu, the footer and the second hero slide.

The homepage hero is a three-slide slider (connected apps, coaching, CRM), driven by `src/modules/home/hero-slider.ts`. Slide images are real app screens with example data in `assets/public/hero/`. Autoplay pauses on hover and focus, stops when a visitor picks a slide and is off with reduced motion. Only the first slide may hold the `h1`. Keep its claims aligned with the implemented module. Programmes, the client assistant and community translations describe behavior from [issue 1042](../../docs/tasks/1042-coaching-programmes-assistant-translations.md): deploy its migration, API and Backoffice before this page.

The page is translated into all ten Corely locales. Edit copy in `src/modules/coaching/copy/{locale}.ts` (typed by `CoachingCopy` in `coaching-copy.ts`). German and Vietnamese have separate localized HTML at `/de/coaching` and `/vi/coaching`. The English URL still honors `?lang=` and saved language preferences in the browser. Other translations remain available through the language picker. New homepage strings go in every catalog under `src/modules/home/locales/`. See the [implementation and visual evidence](../../docs/tasks/773-coaching-landing.md).

## Corely Office service pages

The default Corely Office build describes the human-run paperwork pilot in Berlin. The monthly bookkeeping offer has a separate local preview. The homepage links to it from the second hero slide, the desktop and mobile menus, and the footer column “Make it yours”. These are ordinary links (`data-office-link`); `src/modules/home/home.ts` updates their `href` and `hreflang` when the homepage language changes: Vietnamese → `/vi/corely-office`, German → `/de/corely-office`, every other language → `/office` with an “in English” hint in the catalog copy.

| Route               | Language | Built file              |
| ------------------- | -------- | ----------------------- |
| `/vi/corely-office` | `vi`     | `vi/corely-office.html` |
| `/de/corely-office` | `de`     | `de/corely-office.html` |
| `/office`           | `en`     | `office.html`           |

The URL decides the page language; a saved homepage language is ignored. All three pages are rendered at build time by the `corely-office-pages` Vite plugin from one template, so they are complete, indexable HTML before JavaScript runs. The HTML entry files are placeholders.

- Shared facts — routes, contact mode and address, starting price, service area, share images and the illustrative example — live in `src/modules/office/office-content.ts`.
- Localized copy lives in `src/modules/office/copy/{vi,de,en}.ts`. Keep the three versions equivalent; Vietnamese and German need native review before release.
- `src/modules/office/render-office-page.ts` renders metadata, reciprocal `hreflang` alternates, JSON-LD (`Organization`, `Service`, `WebPage`) and the page body. `office.ts` only adds the copy-address button and analytics.
- Share images are `assets/public/office/corely-office-{vi,de,en}.png` (1200 × 630), served at `/office/…`. Regenerate them after hero copy changes with `pnpm --filter @corely/landing exec tsx scripts/render-office-share-images.ts`.

**Contact mode.** `contactMode: "direct"` is the launch variant without a form: a mail link with a non-sensitive message per interest, a copyable address, and a WhatsApp link (`officeService.whatsapp`, +49 1512 1751791) that opens `wa.me` with a short localized, non-sensitive prefilled message. The default paperwork pilot uses `hi@corely.one`. The local monthly preview uses `ha@corely.one`. The page never shows a form or claims a request was received. Enable a form only after the destination, recipients, retention and abuse protection are approved and a synthetic submission has been verified; the homepage `#brief-form` stays a local download.

**Monthly bookkeeping preview.** From the repository root, build and serve the Germany-wide offer in Vietnamese, German and English:

```sh
pnpm --filter @corely/landing exec tsx scripts/render-office-share-images.ts --preview
pnpm --filter @corely/landing build --mode office-preview
pnpm --filter @corely/landing preview --mode office-preview --host 127.0.0.1 --port 4181 --strictPort
```

Open [the Vietnamese preview](http://127.0.0.1:4181/vi/corely-office), [German](http://127.0.0.1:4181/de/corely-office), [English](http://127.0.0.1:4181/office), or [homepage discovery in Vietnamese](http://127.0.0.1:4181/?lang=vi). This mode writes to ignored `tmp/landing-office-preview` and marks the Office pages and homepage as `noindex`. The usual `dist` build serves the indexable, quote-only paperwork pilot.

Before publishing the monthly offer, verify the responsible provider’s authority and the included bookkeeping scope, the starting package and volume, VAT basis, and availability across Germany. Confirm the customer document channel, human review and owner-controlled handover in practice. Confirm someone monitors the Office inbox and WhatsApp. The documented Requests workflow is for Backoffice staff.

**Analytics.** Optional homepage, signup and Office measurement requires visitor consent and an explicitly approved EU project. See the [PostHog owner checklist and review procedure](docs/office-posthog.md) for the event contract, local testing and dashboard setup.

### Test both Office builds locally

Leave the monthly preview running on port 4181. In a second terminal at the repository root, build and serve the default pilot on port 4182.

```sh
pnpm --filter @corely/landing build
pnpm --filter @corely/landing preview --host 127.0.0.1 --port 4182 --strictPort
```

In a third terminal at the repository root, point `BASE_URL` at the default pilot and `OFFICE_PREVIEW_URL` at the monthly preview. The suite skips the monthly checks when `OFFICE_PREVIEW_URL` is unset.

```sh
BASE_URL=http://127.0.0.1:4182 OFFICE_PREVIEW_URL=http://127.0.0.1:4181 \
  pnpm --filter @corely/e2e exec playwright test --config playwright.landing.config.ts tests/landing-corely-office.spec.ts
```

In PowerShell, set the two URLs before running the suite.

```powershell
$env:BASE_URL = 'http://127.0.0.1:4182'
$env:OFFICE_PREVIEW_URL = 'http://127.0.0.1:4181'
pnpm --filter @corely/e2e exec playwright test --config playwright.landing.config.ts tests/landing-corely-office.spec.ts
```

On a deployed preview, also confirm direct loads and refreshes of the three clean URLs, one-hop redirects of the trailing-slash and `.html` variants, share-image responses and the Vietnamese Facebook link preview.

**Release and rollback.** Release with the landing release procedure after the copy, contact address, privacy/provider details and any prices are approved. Verify production separately; a merge is not a deployment. To roll back, revert the ticket commit, or remove the three Vercel rewrites and the homepage links to hide the pages.

## Blog

Production builds read the `ha-corely` editorial workspace at `https://api.corely.one`. Override these public build settings with `VITE_LANDING_CMS_WORKSPACE_SLUG` and `VITE_LANDING_CMS_API_URL`. In development, set the workspace slug in `apps/landing/.env.local`. The development API defaults to `http://localhost:3000`.

Writers manage articles in **CMS → Posts** in Backoffice. Both `/blog` and `/blog/:slug` read published posts from the existing unauthenticated CMS API. The editorial workspace must have public publishing enabled with CMS allowed. Verify the public workspace configuration before rollout, including explicit settings for any other public modules that should stay closed.

Follow the [landing release procedure](#vercel-releases). Confirm both CMS list and detail requests succeed anonymously before promoting the landing build.

The previous freelancer invoicing guide URL temporarily redirects to `/blog/time-tracking-and-invoicing-for-freelancers`. Verify that the published destination is readable before promotion. Keep the redirect temporary until the live permalink and its rollback path have been checked.

## Vietnamese shop owner's handbook

`/vi/so-tay` serves Vietnamese HTML with the adviser guide, verified launch update and German templates from `vi/so-tay.html`. The comparison and checklist live in `src/modules/handbook/`. The checklist keeps checkmarks by calendar month in the visitor's browser and uses the German time zone for the default month.

Publish Vietnamese handbook articles in **CMS → Posts** under the configured editorial workspace with the exact tag `so-tay-chu-tiem-vi`. The page reads the latest six from the public CMS and links to their existing blog permalinks. Lead each article with the direct answer, write a useful excerpt, and include relevant official sources and effective dates. Update the featured notice in the static page when a more relevant development supersedes it and refresh the social card when its copy changes.

Before release, verify a published and tagged article anonymously through both the list and permalink, along with the handbook's canonical URL and social image. The handbook tools and sourced featured notice are available independently of the feed.

## Local development

```bash
pnpm --filter @corely/landing dev
```

## Build

```bash
pnpm --filter @corely/landing build
```

## Vercel releases

The `soloroute/corely-landing` project serves `corely.one` and redirects `www.corely.one` to it. Keep the Git connection on `main` and verify these project settings before releasing.

| Vercel setting                                  | Expected value                           |
| ----------------------------------------------- | ---------------------------------------- |
| Root Directory                                  | `apps/landing`                           |
| Include source files outside the Root Directory | Enabled for workspace dependencies       |
| Install Command                                 | `pnpm install --frozen-lockfile`         |
| Build Command                                   | `pnpm --filter @corely/landing... build` |
| Output Directory                                | `dist`                                   |
| Auto-assign Custom Production Domains           | Disabled                                 |

Vercel reads [vercel.json](./vercel.json) from the project root. It contains the route definitions and disables Git-triggered deployments. Manual promotion also protects the public domains if a build runs unexpectedly. The [routing incident](../../docs/tasks/756-landing-vercel-routing.md) explains why the project root matters.

Follow the [release skill](../../.agents/skills/release/SKILL.md) and run these commands from the **repository root** of a clean checkout of the verified release commit on `main`. Check the project settings and record both current deployment IDs before staging. Omit `--local-config` so the build tests automatic configuration discovery.

```sh
vercel link --yes --scope soloroute --project corely-landing
vercel project inspect corely-landing --scope soloroute
vercel api /v9/projects/corely-landing --scope soloroute | \
  node -e "const p=JSON.parse(require('node:fs').readFileSync(0,'utf8')); console.log(p.link.productionBranch, p.sourceFilesOutsideRootDirectory, p.autoAssignCustomDomains)"
vercel inspect https://corely.one --scope soloroute
vercel inspect https://www.corely.one --scope soloroute
vercel deploy --prod --skip-domain --archive=tgz --yes --scope soloroute \
  --meta "corelyReleaseCommit=$(git rev-parse HEAD)" --meta corelySurface=landing
```

Verify the Ready deployment's SHA and that production still serves the recorded deployment. On the staged URL, open and refresh `/`, `/crm`, `/privacy`, the three Office URLs, `/vi/so-tay`, `/blog`, a published article and `/sitemap.xml`, which should list that article. Check page content as well as the status. Confirm that `/this-page-does-not-exist` and `/llms.txt` return 404 and that `/crm/` and `/crm.html` redirect to `/crm`. Follow the handbook feed to a Vietnamese post and back. Check the Office and handbook redirects and the temporary freelancer guide redirect.

After verification, run `vercel promote <verified-deployment-url> --scope soloroute`. Recheck both domains, the path-preserving www redirect, the routes and the automatic domain assignment setting. For rollback, restore the recorded working deployment using Vercel's [Instant Rollback](https://vercel.com/docs/instant-rollback). A deployment rollback leaves CMS settings and published posts unchanged.

## Vercel routing note

`index.html` serves `/`. The marketing and legal pages, the three Office URLs, `/vi/so-tay` and the Fieldnotes URLs have explicit HTML rewrites. The blog and sitemap route to `api/blog.mjs`. Unknown paths use `404.html`, and the blog handler returns 404 for missing articles. Trailing-slash and `.html` variants redirect once to the clean URL. Vite development and preview use the local routes from `vercel.json`. Vercel also proxies `/web` and `/vi/nails`. The `/docs` route redirects to Mintlify.

## Homepage languages

The homepage uses the Backoffice locale list. It selects a supported language from the URL, the visitor's saved choice, or the browser language, in that order. Try `/?lang=de` to preview a language directly. The static HTML and metadata are in English.

When editing homepage copy, update the corresponding entries in `src/modules/home/locales/`. Catalog keys use the English text with whitespace collapsed. Copy around links and other inline elements has one key per text segment. Keep placeholders such as `{count}` in the translations.

## SEO and FAQ updates

- Use the [Google Search Console runbook](docs/google-search-console.md) for DNS verification, final sitemap submission, URL Inspection, reporting, and the offline `check:seo` and landing browser commands.
- Edit the homepage metadata and FAQ in `index.html`. Vite inserts the homepage sections from `src/modules/home/sections/` in both development and production. Homepage styles and interactions are in `src/modules/home/`.
- The Fieldnotes guides include their own metadata and are marked `noindex` while they are editorial drafts.
- For React routes, edit `src/shared/seo/pages.ts`. Set `VITE_SITE_URL` to override their default canonical origin from `src/shared/lib/site.ts`.
- Maintain the approved canonical URLs in `assets/sitemap.xml`. Keep legal pages, editorial drafts, aliases and routes awaiting public content out of the list. The crawler policy and canonical sitemap URL live in `assets/public/robots.txt`.

### Blog and sitemap

The landing Vercel project renders `/blog`, paginated index pages, and articles through
`api/blog.mjs`. The build emits the server bundle in `server-dist` and the browser assets in
`dist`. The function reads the existing published-only CMS API at request time. The CMS
base URL and workspace still use `VITE_LANDING_CMS_API_URL` and
`VITE_LANDING_CMS_WORKSPACE_SLUG`, with the existing production defaults. No CMS call runs
during the build.

Successful HTML and XML responses can stay in the shared cache for up to 60 seconds.
Unpublished or unknown articles return 404. CMS outages return 503 with no shared cache.
The sitemap merges the route list in `assets/sitemap.xml` with the published CMS entries and
their update times. Keep that file out of `assets/public`. Vercel serves built files before
rewrites, so a `dist/sitemap.xml` would replace the merged version.
The API can take about 20 seconds to start after an idle period. The function waits up to 25
seconds for the CMS, and `maxDuration` in `vercel.json` allows it 30.
German and Vietnamese coaching are indexed at `/de/coaching` and `/vi/coaching`. The homepage
and other coaching translations continue to use their existing browser language controls.

Run `pnpm --filter @corely/landing build` and `pnpm --filter @corely/landing check:seo`.
Then use the normal preview to check the blog, a published article, an unknown article,
both coaching URLs and `/sitemap.xml` using ordinary HTTP requests without JavaScript.
