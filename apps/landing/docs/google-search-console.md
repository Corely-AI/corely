# Google Search Console for Corely.one

## Set up the Domain property

1. Open [Google Search Console](https://search.google.com/search-console/) with a company-controlled Google account. Check for an existing `corely.one` property first. If a colleague already owns it, ask them for the access you need. Otherwise choose **Add property → Domain** and enter `corely.one` without `https://`, `www` or a path.
2. Follow the DNS instructions Google gives you. If it asks for a TXT record, add a new TXT record at the root of the authoritative `corely.one` zone (`@` or blank, depending on the DNS interface). Paste Google's exact value. If Google specifies a different record type, use that type and its exact values. Keep all existing TXT, email, SPF, DKIM and verification records. The public nameservers were `ns1.vercel-dns.com` and `ns2.vercel-dns.com` on 13 December 2026. Recheck with `dig +short NS corely.one`. If they still point to Vercel, use the team's **Domains → corely.one → DNS Records**. Click **Verify** in Google and keep the new record in place. If verification fails, check the zone, record name, value and propagation before trying again. Keep credentials and account screenshots out of Git. [Google's DNS verification instructions](https://support.google.com/webmasters/answer/9008080?hl=en) · [Vercel's DNS instructions](https://vercel.com/docs/domains/managing-dns-records)

## After the approved release

3. Open [robots.txt](https://corely.one/robots.txt) and [sitemap.xml](https://corely.one/sitemap.xml) in a signed-out window. The first should be plain text with the sitemap URL. The second should be XML with the intended canonical URLs. In **Sitemaps**, check for an existing submission of `https://corely.one/sitemap.xml`. Submit it if needed, then check whether Google processed it and reported any errors. Indexing is checked separately. [Sitemaps report](https://support.google.com/webmasters/answer/7451001?hl=en)
4. Use **URL Inspection** for [Vietnamese Office](https://corely.one/vi/corely-office) first, then [the homepage](https://corely.one/), [English Office](https://corely.one/office) and [German Office](https://corely.one/de/corely-office). Inspect the indexed version first, then choose **Test live URL**. Check availability, indexability and rendered content. When Google shows its selected canonical in the indexed result, compare it with the page's declared canonical. Request indexing for a few important new or fixed pages once they are live. Repeat for the handbook and the first Vietnamese guide after publication. A request does not guarantee indexing or ranking. [URL Inspection help](https://support.google.com/webmasters/answer/9012289?hl=en)

## Review search performance once a week

5. Open **Performance → Search results** and choose **Web**. Compare the last 28 complete days with the preceding 28 once there is enough data. Filter **Page → Exact URL** to `https://corely.one/vi/corely-office`, then compare Germany with all countries. Review queries, impressions, clicks, CTR and average position. Germany is a country filter. Use the queries themselves to look for Vietnamese phrasing, such as the hypothesis `tìm Steuerberater cho tiệm nail`. A Domain property includes subdomains. For a broader marketing-site report, use **Page → Custom (regex)** and enter `^https://corely\.one/`. Record low volume when it limits the comparison. Keep personal search data and account exports out of Git. [Search performance report](https://support.google.com/webmasters/answer/7576553?hl=en)
6. Copy the blank row below each week. Search Console measures visibility and clicks in Google Search. PostHog, if enabled, measures permitted activity on the site and reports contact clicks. The founder counts actual inquiries and paid pilots from business records. Use “not measured” when PostHog is off. Keep the counts at their own scope and avoid joining search queries to people or calculating conversion rates from unmatched totals.

| Period                              | Page                | Country | Impressions | Clicks |  CTR | Avg position | PostHog contact clicks | Actual inquiries | Paid pilots | Next action                                                                           |
| ----------------------------------- | ------------------- | ------- | ----------: | -----: | ---: | -----------: | ---------------------- | ---------------: | ----------: | ------------------------------------------------------------------------------------- |
|                                     |                     |         |             |        |      |              |                        |                  |             |                                                                                       |
| **Hypothetical** · 28 complete days | `/vi/corely-office` | Germany |         180 |      9 | 5.0% |         11.4 | Not measured           |      0 confirmed | 0 confirmed | Check which searches generated the impressions and test the email and WhatsApp links. |

Few impressions over comparable periods point to a discovery question. Check indexing and whether the page appears for relevant searches. Sustained relevant clicks with few confirmed inquiries point to a contact question. Check the contact flow and how inquiries are counted. The hypothetical row has too little evidence to assign a cause.

## Route inventory

Paths below refer to `https://corely.one` unless another host is shown. Authoring baseline: PR #751 at `a443f3891`. Production was checked on 13 December 2026 using public GETs and a rendered browser without external analytics. The revised build was checked locally. A hosted preview and Google's indexed view are separate checks.

| Route and canonical                                        | HTML before JavaScript / effective robots                                                                                                                           | Sitemap before → revised, and redirects                                                                                        |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `/` → `/`                                                  | Full static HTML. `max-image-preview:large`, indexing allowed.                                                                                                      | In → in. Localized queries canonicalize to `/`.                                                                                |
| `/office` → `/office`                                      | Full English HTML from the shared Office renderer. `index, follow`, with large image previews.                                                                      | In → in. Slash and `.html` aliases redirect to the clean URL.                                                                  |
| `/vi/corely-office` → `/vi/corely-office`                  | Full Vietnamese Office HTML. Same indexing directive and reciprocal alternates.                                                                                     | In → in. Slash and `.html` aliases redirect to the clean URL.                                                                  |
| `/de/corely-office` → `/de/corely-office`                  | Full German Office HTML. Same indexing directive and reciprocal alternates.                                                                                         | In → in. Slash and `.html` aliases redirect to the clean URL.                                                                  |
| `/crm` → `/crm`                                            | Dedicated metadata in the initial response. React renders the page and `index, follow`.                                                                             | In → in. Direct GET succeeded.                                                                                                 |
| `/company`, `/freelancer`, `/developers` → respective URLs | Shared React shell, then self-canonical and `index, follow`. Initial HTML has no robots directive.                                                                  | In → in for each. Direct GETs succeeded.                                                                                       |
| `/privacy`, `/terms` → respective URLs                     | Shared React shell, then usable pages with self-canonicals and `noindex, nofollow`. Initial HTML has no robots directive.                                           | In → out for each. Direct GETs succeeded.                                                                                      |
| `/blog` → `/blog`                                          | Shared React shell. Renders `noindex, nofollow` until public posts are available. Production CMS returned `404 Public:NotPublished`.                                | In → out until the public list works. Direct GET served the shell.                                                             |
| `/vi/so-tay` → `/vi/so-tay` in the build                   | Full Vietnamese HTML in this branch with an indexable self-canonical. Production currently serves the React fallback, which renders `/404` and `noindex, nofollow`. | In on branch and absent in production → out pending public launch checks. Slash and `.html` aliases are defined on the branch. |
| Three static Fieldnotes drafts                             | Full HTML marked `noindex, nofollow`.                                                                                                                               | Out → out. The former freelancer guide separately redirects to a blog article.                                                 |
| `/vi/nails`, `/web`, `/docs`, `/assets/*`                  | Proxy routes. Nails and web declare canonicals on their own subdomains. Production `/docs` returned 404.                                                            | Out → out. Proxy behavior is outside this sitemap change.                                                                      |

**Editorial follow-up.** The blog and handbook render normal article anchors after the public CMS responds. The blog's older pages require JavaScript pagination buttons, and the sitemap has no article publish/update/unpublish automation. Once public publishing works, verify the first published permalink and re-add the blog index. After the handbook serves its actual content publicly, verify the URL and add it to the static sitemap and update the test expectation. For ongoing article discovery, add crawlable pagination or a small published-only sitemap using the public CMS, including removal on unpublish. Keep private drafts and external CMS calls out of the landing build.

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

Expect HTTP 200 on the final URLs, one redirect for each Office alias, `text/plain` for robots, and XML for the sitemap. The homepage and each Office version should have its own canonical, real content and no `noindex` in the response or headers. Inspect secondary pages in the browser because React applies their metadata. Google verification, sitemap processing and indexing need to be checked inside Search Console.

**Rollback.** Revert the Search Console follow-up commit in PR #751 to restore the previous sitemap and validation files, then use the normal landing release workflow. The Search Console DNS ownership record is independent of the application rollback.
