# Corely Landing App

A Vite marketing site for Corely. The homepage and Fieldnotes guides use static HTML. Other marketing and legal routes render through React Router.

## CRM introduction

`/crm` introduces the CRM workflows with real screenshots from a synthetic local workspace. The page uses the shared marketing shell and request-access email flow. It is English, like the existing secondary marketing pages; homepage discovery text is included in all existing homepage locale catalogs.

Edit `src/modules/crm/screens/crm-page.tsx` for visible copy and `crm.html` for the metadata served before JavaScript runs. Keep their titles, descriptions, canonical URL and social image aligned. The screenshot assets live under `assets/public/crm/` and are served at `/crm/*.png`, outside the existing `/assets` proxy. See the [implementation and visual evidence](../../docs/tasks/656-crm-website-introduction.md).

## Corely Office service pages

Corely Office is a human-run paperwork service, not an installable app. The homepage links to it from a compact announcement at the top of the hero and from the footer column “Make it yours”. Both are ordinary links (`data-office-link`); `src/modules/home/home.ts` updates their `href` and `hreflang` when the homepage language changes: Vietnamese → `/vi/corely-office`, German → `/de/corely-office`, every other language → `/office` with an “in English” hint in the catalog copy.

| Route               | Language | Built file              |
| ------------------- | -------- | ----------------------- |
| `/vi/corely-office` | `vi`     | `vi/corely-office.html` |
| `/de/corely-office` | `de`     | `de/corely-office.html` |
| `/office`           | `en`     | `office.html`           |

The URL decides the page language; a saved homepage language is ignored. All three pages are rendered at build time by the `corely-office-pages` Vite plugin from one template, so they are complete, indexable HTML before JavaScript runs. The HTML entry files are placeholders.

- Shared facts — routes, contact mode and address, pricing gate, service area, share images and the illustrative example — live in `src/modules/office/office-content.ts`.
- Localized copy lives in `src/modules/office/copy/{vi,de,en}.ts`. Keep the three versions equivalent; Vietnamese and German need native review before release.
- `src/modules/office/render-office-page.ts` renders metadata, reciprocal `hreflang` alternates, JSON-LD (`Organization`, `Service`, `WebPage`) and the page body. `office.ts` only adds the copy-address button and analytics.
- Share images are `assets/public/office/corely-office-{vi,de,en}.png` (1200 × 630), served at `/office/…`. Regenerate them after hero copy changes with `pnpm --filter @corely/landing exec tsx scripts/render-office-share-images.ts`.

**Contact mode.** `contactMode: "direct"` is the launch variant without a form: a mail link with a non-sensitive subject per interest, a copyable address, and a WhatsApp link (`officeService.whatsapp`, +49 1512 1751791) that opens `wa.me` with a short localized, non-sensitive prefilled message. The page never shows a form or claims a request was received. Enable a form only after the destination, recipients, retention and abuse protection are approved and a synthetic submission has been verified; the homepage `#brief-form` stays a local download.

**Pricing gate.** `pricingApproved: false` keeps numeric prices, document limits and `Offer` structured data out of the HTML, metadata and share images. The pages show “Request pilot pricing”. Publish prices only after the service owner approves price, VAT wording, scope and availability.

**Analytics.** With `VITE_POSTHOG_KEY`, `src/shared/lib/landing-analytics.ts` sends `office_promo_view`, `office_promo_click`, `office_detail_view`, `office_contact_start`, `office_email_click` and `office_whatsapp_click` with allowlisted `locale`, `placement` and `offer` only, and strips query strings from their URLs. `office_inquiry_accepted` is reserved for a future server-accepted form. Email and WhatsApp clicks are not inquiries.

**Preview checks.** Build, serve with `vite preview` and run `tests/landing-corely-office.spec.ts` from `apps/e2e` with `BASE_URL` pointing at the preview. On the deployed preview also confirm direct loads and refreshes of the three clean URLs, one-hop redirects of the trailing-slash and `.html` variants, the share-image responses and the Vietnamese Facebook link preview.

**Release and rollback.** Release with the landing release procedure after the copy, contact address, privacy/provider details and any prices are approved. Verify production separately; a merge is not a deployment. To roll back, revert the ticket commit, or remove the three Vercel rewrites and the homepage links to hide the pages.

## Blog

Production builds read the `ha-corely` editorial workspace at `https://api.corely.one`. Override these public build settings with `VITE_LANDING_CMS_WORKSPACE_SLUG` and `VITE_LANDING_CMS_API_URL`. In development, set the workspace slug in `apps/landing/.env.local`. The development API defaults to `http://localhost:3000`.

Writers manage articles in **CMS → Posts** in Backoffice. Both `/blog` and `/blog/:slug` read published posts from the existing unauthenticated CMS API. The editorial workspace must have public publishing enabled with CMS allowed. Verify the public workspace configuration before rollout, including explicit settings for any other public modules that should stay closed.

For production, stage and verify the direct blog URLs using the landing Vercel config as described in the [landing release record](../../docs/tasks/579-release-corely-landing.md). Confirm both CMS list and detail requests succeed anonymously before promoting the landing build.

The previous freelancer invoicing guide URL temporarily redirects to `/blog/time-tracking-and-invoicing-for-freelancers`. Verify that the published destination is readable before promotion. Keep the redirect temporary until the live permalink and its rollback path have been checked.

## Vietnamese shop owner's handbook

`/vi/so-tay` serves Vietnamese HTML with the adviser guide, verified launch update and German templates from `vi/so-tay.html`. The comparison and checklist live in `src/modules/handbook/`. The checklist keeps checkmarks by calendar month in the visitor's browser and uses the German time zone for the default month.

Publish Vietnamese handbook articles in **CMS → Posts** under the configured editorial workspace with the exact tag `so-tay-chu-tiem-vi`. The page reads the latest six from the public CMS and links to their existing blog permalinks. Lead each article with the direct answer, write a useful excerpt, and include relevant official sources and effective dates. Update the featured notice in the static page when a more relevant development supersedes it and refresh the social card when its copy changes.

Before release, verify a published and tagged article anonymously through both the list and permalink, along with the handbook's canonical URL and social image. Add the handbook to the static sitemap once the public URL serves the guide. The handbook tools and sourced featured notice are available independently of the feed.

## Local development

```bash
pnpm --filter @corely/landing dev
```

## Build

```bash
pnpm --filter @corely/landing build
```

## Vercel routing note

`index.html` serves `/`; `/crm` uses `crm.html` with dedicated link-preview metadata and the React CRM page. `/office`, `/vi/corely-office` and `/de/corely-office` map to their generated HTML files before the catch-all. Vercel maps the Fieldnotes URLs to their HTML files in `guides/` and sends remaining marketing and legal routes to `secondary-pages.html`. Vite development and preview serve the same landing routes. The existing Vercel proxy rewrites serve `/web`, `/vi/nails`, and `/docs` in the hosted environment.

## Homepage languages

The homepage uses the Backoffice locale list. It selects a supported language from the URL, the visitor's saved choice, or the browser language, in that order. Try `/?lang=de` to preview a language directly. The static HTML and metadata are in English.

When editing homepage copy, update the corresponding entries in `src/modules/home/locales/`. Catalog keys use the English text with whitespace collapsed. Copy around links and other inline elements has one key per text segment. Keep placeholders such as `{count}` in the translations.

## SEO and FAQ updates

- Use the [Google Search Console runbook](docs/google-search-console.md) for DNS verification, final sitemap submission, URL Inspection, reporting, and the offline `check:seo` and landing browser commands.
- Edit the homepage metadata and FAQ in `index.html`. Vite inserts the homepage sections from `src/modules/home/sections/` in both development and production. Homepage styles and interactions are in `src/modules/home/`.
- The Fieldnotes guides include their own metadata and are marked `noindex` while they are editorial drafts.
- For React routes, edit the `Seo` component usage inside each page module. Set `VITE_SITE_URL` to override their default canonical origin from `src/shared/lib/site.ts`.
- Maintain the approved canonical URLs in `assets/public/sitemap.xml`. Keep legal pages, editorial drafts, aliases and routes awaiting public content out of the list. The crawler policy and canonical sitemap URL live in `assets/public/robots.txt`.
