# Corely Landing App

A Vite marketing site for Corely. The homepage and Fieldnotes guides use static HTML. Other marketing and legal routes render through React Router.

## CRM introduction

`/crm` introduces the CRM workflows with real screenshots from a synthetic local workspace. The page uses the shared marketing shell and request-access email flow. It is English, like the existing secondary marketing pages; homepage discovery text is included in all existing homepage locale catalogs.

Edit `src/modules/crm/screens/crm-page.tsx` for visible copy and `crm.html` for the metadata served before JavaScript runs. Keep their titles, descriptions, canonical URL and social image aligned. The screenshot assets live under `assets/public/crm/` and are served at `/crm/*.png`, outside the existing `/assets` proxy. See the [implementation and visual evidence](../../docs/tasks/656-crm-website-introduction.md).

## Blog

Production builds read the `ha-corely` editorial workspace at `https://api.corely.one`. Override these public build settings with `VITE_LANDING_CMS_WORKSPACE_SLUG` and `VITE_LANDING_CMS_API_URL`. In development, set the workspace slug in `apps/landing/.env.local`. The development API defaults to `http://localhost:3000`.

Writers manage articles in **CMS → Posts** in Backoffice. Both `/blog` and `/blog/:slug` read published posts from the existing unauthenticated CMS API. The editorial workspace must have public publishing enabled with CMS allowed. Verify the public workspace configuration before rollout, including explicit settings for any other public modules that should stay closed.

For production, stage and verify the direct blog URLs using the landing Vercel config as described in the [landing release record](../../docs/tasks/579-release-corely-landing.md). Confirm both CMS list and detail requests succeed anonymously before promoting the landing build.

The previous freelancer invoicing guide URL temporarily redirects to `/blog/time-tracking-and-invoicing-for-freelancers`. Verify that the published destination is readable before promotion. Keep the redirect temporary until the live permalink and its rollback path have been checked.

## Local development

```bash
pnpm --filter @corely/landing dev
```

## Build

```bash
pnpm --filter @corely/landing build
```

## Vercel routing note

`index.html` serves `/`; `/crm` uses `crm.html` with dedicated link-preview metadata and the React CRM page. Vercel maps the Fieldnotes URLs to their HTML files in `guides/` and sends remaining marketing and legal routes to `secondary-pages.html`. Vite development and preview serve the same landing routes. The existing Vercel proxy rewrites serve `/web`, `/vi/nails`, and `/docs` in the hosted environment.

## Homepage languages

The homepage uses the Backoffice locale list. It selects a supported language from the URL, the visitor's saved choice, or the browser language, in that order. Try `/?lang=de` to preview a language directly. The static HTML and metadata are in English.

When editing homepage copy, update the corresponding entries in `src/modules/home/locales/`. Catalog keys use the English text with whitespace collapsed. Copy around links and other inline elements has one key per text segment. Keep placeholders such as `{count}` in the translations.

## SEO and FAQ updates

- Edit the homepage metadata and FAQ in `index.html`. Vite inserts the homepage sections from `src/modules/home/sections/` in both development and production. Homepage styles and interactions are in `src/modules/home/`.
- The Fieldnotes guides include their own metadata and are marked `noindex` while they are editorial drafts.
- For React routes, edit the `Seo` component usage inside each page module. Set `VITE_SITE_URL` to override their default canonical origin from `src/shared/lib/site.ts`.
- Update static SEO files in `apps/landing/assets/public/robots.txt`, `apps/landing/assets/public/sitemap.xml`, and `apps/landing/assets/public/rss.xml` when routes or the primary domain change.
