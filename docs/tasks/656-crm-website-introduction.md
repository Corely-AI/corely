# #656 — CRM website introduction

## Tracking and outcome

- [Issue #656](https://github.com/Corely-AI/corely/issues/656), related to [epic #611](https://github.com/Corely-AI/corely/issues/611).
- Branch: `656-crm-website-introduction`; intended PR base: `611-crm-epic-review`.
- Inspected base: `5d4a17fd49c4a87a5df0add16cd894b01698b4d9`. The default branch remains `development`.
- Introduce CRM at `/crm` on the existing marketing website, with product screenshots, clear feature copy, homepage/navigation discovery and the existing request-access flow.
- No deployment, signup changes, new service, schema, live customer data or new product availability claim.

## Reuse and implementation

The owner is `apps/landing`. Reuse its React Router, marketing shell, Corely logo, Inter typography, tokens, buttons, SEO helper and mailto access flow. The homepage retains its static HTML composition and locale catalogs.

1. Add the CRM page with pipelines, customer context, follow-ups, CSV/search/view tools, reporting, optional AI and a short FAQ.
2. Capture real board and report screens in a synthetic workspace on the isolated local CRM stack. Six example opportunities are split across Discovery, Qualified and Proposal in the New business pipeline. All screenshot names and amounts are examples; the capture fixture cleans its tenant after use.
3. Keep assets under `/crm/` so they bypass the existing hosted `/assets` proxy. Explicit dimensions reserve image space; the report loads lazily; both screenshots open at full size and have descriptive alternatives.
4. Add `crm.html` as a Vite build input and map the route in Vite development/preview and Vercel. Its canonical and social metadata work without JavaScript. Retain the existing homepage, guide and secondary-route handling.
5. Link CRM from homepage navigation, the Customers card, shared navigation/footer and sitemap. Translate the new homepage discovery text in all nine existing non-English catalogs.
6. Move shared desktop navigation to the large breakpoint to fit the additional link. Give the mobile disclosure an expanded state, 44px menu targets, a bounded scroll area and Escape dismissal with focus restoration.

## Verification

Fresh checks on 2026-12-04, against the working tree above the inspected base:

| Check                                                                                                                                                                                            | Result and limits                                                                                                                                                                                                                                   |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm --filter @corely/landing build`                                                                                                                                                            | Passed. Existing Browserslist age and upstream Zod annotation warnings remain.                                                                                                                                                                      |
| `pnpm --filter @corely/landing typecheck`                                                                                                                                                        | Passed.                                                                                                                                                                                                                                             |
| `pnpm --filter @corely/landing lint`                                                                                                                                                             | Passed, with one pre-existing non-null assertion warning in unchanged `src/main.tsx:5`.                                                                                                                                                             |
| `BASE_URL=http://127.0.0.1:8656 pnpm --filter @corely/e2e exec playwright test tests/landing-crm.spec.ts --project chromium --workers 1 --reporter=list --output=test-results/656-landing-final` | 4 passed in 13.6s against the production build served in Docker.                                                                                                                                                                                    |
| Vite preview HTTP checks, port 8657                                                                                                                                                              | Homepage, CRM with/without trailing slash, company, blog, existing guide and both PNG assets returned 200 with appropriate content types. CRM HTML contained its social metadata. This does not validate live CMS content or hosted Vercel routing. |
| Responsive/browser checks                                                                                                                                                                        | Chromium at 320, 390, 768, 1024 and 1440px: no horizontal overflow on the homepage or CRM page. German homepage discovery opens the English CRM page.                                                                                               |
| Interaction checks                                                                                                                                                                               | Homepage discovery, shared Company/CRM navigation, Enter/Tab/Escape mobile navigation, focus restoration, FAQ disclosure, feature anchor, image enlargement and access-email hrefs passed. No email was sent.                                       |
| Formatting and links                                                                                                                                                                             | Changed text files passed installed Prettier; eight new relative documentation links resolved. The tracked content/filename product-name scan remained clear.                                                                                       |
| Visual review                                                                                                                                                                                    | Inspected rendered desktop and phone layouts, populated screenshots, hierarchy, wrapping and button placement. Product images are small previews on phones and can be enlarged.                                                                     |

Docker preview: task-owned `corely-crm-656-landing`, `node:22.19.0-bookworm-slim`, loopback port 8656, read-only production build and a local static server mirroring route fallback. Screenshot source: the existing isolated CRM API/Backoffice/PostgreSQL containers on loopback 3618/8618/5617. No remote CRM workspace was mutated.

An initial capture caught a loading skeleton; it was discarded. Final assets wait for populated board columns and the selected pipeline report. Screenshot capture completed successfully against the local API; no provider delivery was exercised.

## UI/UX evidence

English marketing route `/crm`, anonymous visitor:

- [Desktop page, 1440 × 900 viewport](656-assets/crm-desktop.png).
- [Phone page, 390 × 900 viewport](656-assets/crm-phone.png).
- [Phone FAQ expanded, 390 × 844 viewport](656-assets/crm-phone-faq.png).
- [Pipeline product screenshot](../../apps/landing/assets/public/crm/pipeline.png), 1800 × 800.
- [Reporting product screenshot](../../apps/landing/assets/public/crm/reports.png), 1800 × 1060.

This is static marketing content: data-loading, denied-access and provider-error states are not part of this page. The underlying CRM acceptance evidence remains in the [CRM delivery matrix](../features/crm/crm-delivery-evidence.md).

## Impact and remaining work

No migration, runtime credentials or dependency change. Rollback is the scoped ticket commit. Existing Vercel proxy behavior is retained. The change is for source review; production publication requires a separately authorized release. Chromium was exercised; Firefox, WebKit and physical-device testing were not run.
