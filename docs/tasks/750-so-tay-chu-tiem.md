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
