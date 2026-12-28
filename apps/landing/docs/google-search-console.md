# Google Search Console for Corely.one

## Set up the Domain property

1. Open [Google Search Console](https://search.google.com/search-console/) with a company-controlled Google account. Check for an existing `corely.one` property first. If a colleague already owns it, ask them for the access you need. Otherwise choose **Add property → Domain** and enter `corely.one` without `https://`, `www` or a path.
2. Follow the DNS instructions Google gives you. If it asks for a TXT record, add a new TXT record at the root of the authoritative `corely.one` zone (`@` or blank, depending on the DNS interface). Paste Google's exact value. If Google specifies a different record type, use that type and its exact values. Keep all existing TXT, email, SPF, DKIM and verification records. The public nameservers were `ns1.vercel-dns.com` and `ns2.vercel-dns.com` on 13 December 2026. Recheck with `dig +short NS corely.one`. If they still point to Vercel, use the team's **Domains → corely.one → DNS Records**. Click **Verify** in Google and keep the new record in place. If verification fails, check the zone, record name, value and propagation before trying again. Keep credentials and account screenshots out of Git. [Google's DNS verification instructions](https://support.google.com/webmasters/answer/9008080?hl=en) · [Vercel's DNS instructions](https://vercel.com/docs/domains/managing-dns-records)

## After the approved release

3. Open [robots.txt](https://corely.one/robots.txt) and [sitemap.xml](https://corely.one/sitemap.xml) in a signed-out window. The first should be plain text with the sitemap URL. The second should be XML with the intended canonical URLs. In **Sitemaps**, check for an existing submission of `https://corely.one/sitemap.xml`. Submit it if needed, then check whether Google processed it and reported any errors. Indexing is checked separately. [Sitemaps report](https://support.google.com/webmasters/answer/7451001?hl=en)
4. Use **URL Inspection** for [Vietnamese Office](https://corely.one/vi/corely-office) first, then [the homepage](https://corely.one/), [English Office](https://corely.one/office) and [German Office](https://corely.one/de/corely-office). Inspect the indexed version first, then choose **Test live URL**. Check availability, indexability and rendered content. When Google shows its selected canonical in the indexed result, compare it with the page's declared canonical. Request indexing for a few important new or fixed pages once they are live. Repeat for the handbook and the first Vietnamese guide after publication. A request does not guarantee indexing or ranking. [URL Inspection help](https://support.google.com/webmasters/answer/9012289?hl=en)

5. Open **Indexing → Pages** before and after the release that returns 404 for unknown URLs ([#891](https://github.com/Corely-AI/corely/issues/891)). Note the counts for **Soft 404** and **Crawled – currently not indexed**. Resubmit the sitemap whenever its URLs change.

## Set up Bing Webmaster Tools

DuckDuckGo relies largely on Bing's index, so check it separately.

1. Sign in to [Bing Webmaster Tools](https://www.bing.com/webmasters/) with a company-controlled account and check for an existing `corely.one` site.
2. Choose **Import from Google Search Console**, or add `https://corely.one` and verify it with the DNS record Bing shows. Neither needs a file on the site. Keep existing DNS records.
3. Under **Sitemaps**, submit `https://corely.one/sitemap.xml`.
4. Under **URL Inspection**, check [the homepage](https://corely.one/) and [Vietnamese Office](https://corely.one/vi/corely-office).

## Review search performance once a week

1. Open **Performance → Search results** and choose **Web**. Compare the last 28 complete days with the preceding 28 once there is enough data. Filter **Page → Exact URL** to `https://corely.one/vi/corely-office`, then compare Germany with all countries. Review queries, impressions, clicks, CTR and average position. Germany is a country filter. Use the queries themselves to look for Vietnamese phrasing, such as the hypothesis `tìm Steuerberater cho tiệm nail`. A Domain property includes subdomains. For a broader marketing-site report, use **Page → Custom (regex)** and enter `^https://corely\.one/`. Record low volume when it limits the comparison. Keep personal search data and account exports out of Git. [Search performance report](https://support.google.com/webmasters/answer/7576553?hl=en)
2. Copy the blank row below each week. Search Console measures visibility and clicks in Google Search. PostHog, if enabled, measures permitted activity on the site and reports contact clicks. The founder counts actual inquiries and paid pilots from business records. Use “not measured” when PostHog is off. Keep the counts at their own scope and avoid joining search queries to people or calculating conversion rates from unmatched totals.

| Period                              | Page                | Country | Impressions | Clicks |  CTR | Avg position | PostHog contact clicks | Actual inquiries | Paid pilots | Next action                                                                           |
| ----------------------------------- | ------------------- | ------- | ----------: | -----: | ---: | -----------: | ---------------------- | ---------------: | ----------: | ------------------------------------------------------------------------------------- |
|                                     |                     |         |             |        |      |              |                        |                  |             |                                                                                       |
| **Hypothetical** · 28 complete days | `/vi/corely-office` | Germany |         180 |      9 | 5.0% |         11.4 | Not measured           |      0 confirmed | 0 confirmed | Check which searches generated the impressions and test the email and WhatsApp links. |

Few impressions over comparable periods point to a discovery question. Check indexing and whether the page appears for relevant searches. Sustained relevant clicks with few confirmed inquiries point to a contact question. Check the contact flow and how inquiries are counted. The hypothetical row has too little evidence to assign a cause.

## Route inventory

Paths below refer to `https://corely.one` unless another host is shown. Authoring baseline: PR #751 at `a443f3891`. Production was checked on 13 December 2026 using public GETs and a rendered browser without external analytics. The revised build was checked locally. A hosted preview and Google's indexed view are separate checks. The React page, blog, handbook and unknown-URL rows describe the local build for [#891](https://github.com/Corely-AI/corely/issues/891) from 26 December 2026.

| Route and canonical                                                             | HTML before JavaScript / effective robots                                                                                                   | Sitemap before → revised, and redirects                                        |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `/` → `/`                                                                       | Full static HTML. `max-image-preview:large`, indexing allowed.                                                                              | In → in. Localized queries canonicalize to `/`.                                |
| `/office` → `/office`                                                           | Full English HTML from the shared Office renderer. `index, follow`, with large image previews.                                              | In → in. Slash and `.html` aliases redirect to the clean URL.                  |
| `/vi/corely-office` → `/vi/corely-office`                                       | Full Vietnamese Office HTML. Same indexing directive and reciprocal alternates.                                                             | In → in. Slash and `.html` aliases redirect to the clean URL.                  |
| `/de/corely-office` → `/de/corely-office`                                       | Full German Office HTML. Same indexing directive and reciprocal alternates.                                                                 | In → in. Slash and `.html` aliases redirect to the clean URL.                  |
| `/crm`, `/coaching`, `/company`, `/freelancer`, `/developers` → respective URLs | Full HTML rendered at build time, with self-canonical and `index, follow`.                                                                  | In → in for each. Slash and `.html` aliases redirect to the clean URL.         |
| `/privacy`, `/terms` → respective URLs                                          | Full HTML rendered at build time, with self-canonicals and `noindex, nofollow`.                                                             | Out → out. Slash and `.html` aliases redirect to the clean URL.                |
| `/blog` → `/blog`, and `/blog/:slug`                                            | Shared empty shell without canonical or robots. The browser adds them, with `noindex, nofollow` until posts load. Unknown slugs return 200. | Out → out until the blog ships HTML (#891, slice 4).                           |
| `/vi/so-tay` → `/vi/so-tay`                                                     | Full Vietnamese HTML with an indexable self-canonical.                                                                                      | Out → in. Slash and `.html` aliases redirect to the clean URL.                 |
| Three static Fieldnotes drafts                                                  | Full HTML marked `noindex, nofollow`.                                                                                                       | Out → out. The former freelancer guide separately redirects to a blog article. |
| `/vi/nails`, `/web`, `/docs`, `/assets/*`                                       | External routes. Nails and web declare canonicals on their own subdomains. `/docs` redirects to the public Mintlify documentation.          | Out → out. Proxy behavior is outside this sitemap change.                      |
| Any other path                                                                  | `404.html` with status 404 and `noindex, nofollow`.                                                                                         | Out.                                                                           |

**Editorial follow-up.** The blog and handbook render normal article anchors after the public CMS responds. The blog index and its pagination links are in the initial HTML. The live sitemap includes published articles with their last update time and drops unpublished articles after the CDN cache expires. The public CMS is queried at request time. The landing build does not contact the CMS.

## Run the checks

From the repository root, after dependencies are installed:

```sh
pnpm --filter @corely/landing lint
pnpm --filter @corely/landing typecheck
VITE_LANDING_POSTHOG_APPROVED=false pnpm --filter @corely/landing build
pnpm --filter @corely/landing check:seo
```

The SEO command reads the built XML, robots and HTML offline, including regression fixtures for rejected sitemap URLs, canonicals and Office alternates. Build first. A missing build is a test failure.

Use two terminals for the landing browser tests. In one, serve the built app. In the other, run Playwright from the repository root.

```sh
pnpm --filter @corely/landing preview --host 127.0.0.1 --port 4181 --strictPort
```

```sh
BASE_URL=http://127.0.0.1:4181 pnpm --dir apps/e2e exec playwright test --config playwright.landing.config.ts
```

### Read-only smoke check after release

This fetches public GET responses, follows redirects and saves the headers and bodies for inspection. Run it against production after release. A protected preview may require authentication or send indexing exclusions.

```sh
check_dir=$(mktemp -d)
for route in / /vi/corely-office /office /de/corely-office /vi/corely-office/ /vi/corely-office.html /robots.txt /sitemap.xml; do
  name=$(printf '%s' "$route" | tr '/' '_')
  printf '\n%s\n' "$route"
  curl -sS -L --max-time 15 -D "$check_dir/$name.headers" -o "$check_dir/$name.body" \
    -w 'HTTP %{http_code} | final %{url_effective} | type %{content_type} | redirects %{num_redirects}\n' \
    "https://corely.one$route" || break
  grep -Ei '^HTTP/|^location:|^content-type:|^x-robots-tag:' "$check_dir/$name.headers"
  grep -Ei 'rel="canonical"|hreflang=|name="(robots|googlebot)"|<h1|^Sitemap:|<urlset|<loc>' "$check_dir/$name.body"
done
printf '\nSaved responses in %s\n' "$check_dir"
```

Expect HTTP 200 on the final URLs, one redirect for each Office alias, `text/plain` for robots, and XML for the sitemap. The homepage and each Office version should have its own canonical, real content and no `noindex` in the response or headers. The React pages carry their metadata in the response too. Check the blog and a published article with JavaScript disabled. The initial HTML includes the article, canonical, share image and structured data. An unknown article returns 404. `/this-page-does-not-exist` must return 404. Google verification, sitemap processing and indexing need to be checked inside Search Console.

**Rollback.** Revert the Search Console follow-up commit in PR #751 to restore the previous sitemap and validation files, then use the normal landing release workflow. The Search Console DNS ownership record is independent of the application rollback.
