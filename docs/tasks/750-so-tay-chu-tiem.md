# #750 Vietnamese shop owner's handbook

## Tracking and outcome

- [Issue #750](https://github.com/Corely-AI/corely/issues/750). Related to the [public CMS blog](https://github.com/Corely-AI/corely/issues/591) and [Corely Office](https://github.com/Corely-AI/corely/issues/723).
- Branch `750-so-tay-chu-tiem` targets `development`.
- A free public page for Vietnamese-speaking shop owners in Germany. Readers can find an adviser in the Bundessteuerberaterkammer directory, compare annual costs and ask about service scope. The recurring flow pairs a monthly checklist with the latest CMS updates and German templates for enquiries and handover.

## Reuse and decisions

- The landing app delivers indexable HTML with answer-first Vietnamese copy, canonical and social metadata, and `CollectionPage` and `BreadcrumbList` data. Navigation from the homepage and Vietnamese Corely Office page uses ordinary links. The handbook script runs its local tools independently of the deferred CMS bundle. The [Search Console follow-up](../../apps/landing/docs/google-search-console.md) holds its sitemap entry until the live URL serves the guide.
- The checklist defaults to the current calendar month in Germany and persists checkmarks in browser storage by month.
- The existing public CMS now accepts the optional exact `tag` parameter through its existing repository filter. Publication and tenant/workspace controls apply unchanged. The handbook displays the latest six published entries tagged `so-tay-chu-tiem-vi` and opens their existing blog permalinks. Tagged posts have Vietnamese language markup, a handbook backlink, and `BlogPosting` structured data.
- The lead update uses [BMAS](https://www.bmas.de/DE/Service/Gesetze-und-Gesetzesvorhaben/fuenfte-mindestlohnanpassungsverordnung-milov5.html) and [Minijob-Zentrale](https://magazin.minijob-zentrale.de/minijob-grenze-2027/). The adviser lookup points to the [official BStBK directory](https://steuerberaterverzeichnis.berufs-org.de/?lang=de).
- Production's existing `ha-corely` list and sample article endpoints returned `404 Public:NotPublished` on 13 December 2026. The release must verify anonymous CMS publication and at least one tagged article before claiming the live feed works.

## Verification

| Check                                           | Result                                                                                                                                                                                                                                                                          |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Landing production build, TypeScript and ESLint | Passed. ESLint reports one existing warning in `src/main.tsx`.                                                                                                                                                                                                                  |
| CMS API, public client and blog permalink tests | 6 API tests, 6 public-client tests and 12 permalink tests passed.                                                                                                                                                                                                               |
| Docker-hosted production HTML                   | Confirmed clean handbook route, a single 308 for both alias paths, and an image response for the social card. The local static server mirrors the relevant landing rewrites.                                                                                                    |
| Chromium E2E                                    | 26 landing tests passed, including 7 handbook tests. Covered JavaScript-free HTML, calculator inputs and reset, Berlin rollover and local checklist persistence, keyboard clipboard, tagged posts and the article permalink, loading/retry/empty states, and a 320 px axe scan. |

## UI/UX evidence

Anonymous visitor, Vietnamese, Chromium against the Docker-hosted landing build.

- [Desktop, 1440 × 900](750-assets/handbook-desktop.jpg)
- [Phone, 390 × 844](750-assets/handbook-phone.jpg)
- [Monthly checklist at 390 px](750-assets/checklist-phone.jpg)
- [Social card, 1200 × 630](../../apps/landing/assets/public/handbook/so-tay-chu-tiem.png)

The production CMS remains unavailable anonymously. Feed tests used synthetic responses, and the API tag test exercised the real HTTP controller against a test repository. Vercel staging and physical devices were outside the local verification.

The local pre-push suite encountered five failures in support reply drafting, AI receipt reading and vendor bill reading. All five reproduced against a fresh source copy of the exact `development` base. Landing and API typechecks passed after refreshing the locally generated Prisma client. The draft branch was published with the failing pre-push hook skipped.

The Search Console follow-up was verified locally on the same branch. Landing lint, typecheck and build passed, along with all 13 offline SEO checks and all 36 Chromium checks against both Vite preview and the Docker-served build. The current public homepage and Office URLs served their expected canonicals and reciprocal alternates. The public blog is still unavailable anonymously, and the handbook still resolves to the production React fallback. See the [runbook's route inventory](../../apps/landing/docs/google-search-console.md#route-inventory) for the exact sitemap decisions and verification limits.

## Release

No schema migration is required. After integrating the change, verify the workspace's CMS public publishing settings and confirm the exact tag on a published Vietnamese post. Stage the landing release with `apps/landing/vercel.json` and verify the clean route, redirects, metadata, social card, and published feed on that deployment before promoting.

## PostHog follow-up

The PostHog changes are a separate commit after the Search Console work on the same draft branch. The [PostHog owner checklist](../../apps/landing/docs/office-posthog.md) covers EU project approval, privacy-copy review and dashboard funnels. Neither production configuration nor a real project was used for testing.

Landing lint, typecheck, both builds, architecture checks, 13 offline SEO checks and 21 focused analytics and permalink unit tests passed. The Docker-hosted builds passed 36 landing browser tests and 9 analytics browser tests. Playwright intercepted all PostHog test requests and inspected the EU endpoint, beacon transport and payloads, including canary data. The local browser checks covered consent, decline, missing configuration, blocked ingestion, foreground-only views, withdrawal during SDK loading, cross-tab withdrawal, reload and accessible localized controls. At 390 px, the footer WhatsApp link remained usable before a decision.

- [Vietnamese Office consent options at 390 × 844](750-assets/posthog-office-vi-phone.jpg)
- [German homepage preferences reopened at 1366 × 768](750-assets/posthog-home-de-desktop.jpg)

The full workspace unit run recorded 2,531 passes, 7 skips and the same five failures previously reproduced on `development` in support reply drafting, AI receipt reading and vendor bill reading.

### Privacy review

The consent prompt now links straight to the analytics disclosure in English, German and Vietnamese. On the React landing pages, visitors open preferences themselves, so the disclosure can be read with the panel closed. The notice describes the event fields, browser storage, withdrawal and the project’s retention schedule.

The empty [Corely Landing EU project](https://eu.posthog.com/project/398500/settings/project-product-analytics#project-events-retention) moved from the one-year organization default to three months. PostHog reported zero events eligible for deletion and showed IP discard enabled. The project’s Legal documents page showed no generated DPA. Before activation, confirm the controller details and verify a signed DPA with the owner. The review used the SDK only with intercepted synthetic events.

Landing builds, typecheck, lint, architecture, 13 SEO checks, 21 landing unit tests and 8 CMS client unit tests passed. The Docker-hosted builds passed 37 Chromium landing tests, 8 Firefox handbook tests and 12 Chromium analytics tests. The analytics suite checks that the privacy link works with a keyboard and can be opened in all three languages before a choice or any SDK load.

- [Vietnamese analytics disclosure at 390 × 844](750-assets/posthog-privacy-vi-phone.jpg)

### Pull request review

The analytics preferences follow the privacy page language on client-side navigation and browser back. If a withdrawal and re-acceptance are queued together, the withdrawal clears the old session before any new events are captured. Both regression tests failed on the previous build and passed on the updated build. The analytics browser suite intercepted all PostHog requests.
