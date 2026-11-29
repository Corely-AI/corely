# Corely Landing App

A Vite marketing site for Corely. The homepage and Fieldnotes guides use static HTML. Other marketing and legal routes render through React Router.

## Local development

```bash
pnpm --filter @corely/landing dev
```

## Build

```bash
pnpm --filter @corely/landing build
```

## Vercel routing note

`index.html` serves `/`. Vercel maps the three Fieldnotes URLs to their HTML files in `guides/` and sends remaining marketing and legal routes to `secondary-pages.html`. Vite development and preview serve the same landing routes. The existing Vercel proxy rewrites serve `/web`, `/vi/nails`, and `/docs` in the hosted environment.

## SEO and FAQ updates

- Edit the homepage metadata and FAQ in `index.html`. Vite inserts the homepage sections from `src/modules/home/sections/` in both development and production. Homepage styles and interactions are in `src/modules/home/`.
- The Fieldnotes guides include their own metadata and are marked `noindex` while they are editorial drafts.
- For React routes, edit the `Seo` component usage inside each page module. Set `VITE_SITE_URL` to override their default canonical origin from `src/shared/lib/site.ts`.
- Update static SEO files in `apps/landing/assets/public/robots.txt`, `apps/landing/assets/public/sitemap.xml`, and `apps/landing/assets/public/rss.xml` when routes or the primary domain change.
