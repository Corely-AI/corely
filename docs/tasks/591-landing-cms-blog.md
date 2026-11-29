# Connect the landing blog to the public CMS

## Tracking

- [Issue #591](https://github.com/Corely-AI/corely/issues/591) follows the [landing release](579-release-corely-landing.md).
- Branch `591-landing-cms-blog` targets `main`, which contains the production landing baseline.

## Implementation

The landing blog reads the existing workspace-scoped public CMS list and detail routes. Production builds default to the Ha Corely workspace. The public client uses the shared CMS contracts and sends these requests without session credentials. CMS publication rules and document visibility stay in their existing owners.

The listing uses the CMS cover and excerpt. The article uses sanitized CMS content with document image URLs, captions, headings and lists. The freelancer guide alias redirects to the article permalink.

## Verification

| Check                                                                        | Result                                                                                                                                                           |
| ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Scoped frozen-lockfile install, contracts build, landing build and typecheck | Passed                                                                                                                                                           |
| Landing lint                                                                 | Passed with the existing non-null assertion warning in the entry point                                                                                           |
| API client request tests                                                     | Six passed, including the credentials override and authenticated default                                                                                         |
| Docker-hosted landing build with a fixture CMS                               | Verified blog list, keyboard navigation, direct article loading, four screenshots with captions, missing article, retry, empty page and previous-page navigation |
| Chrome desktop and 390 × 844 mobile                                          | Inspected article rendering and the loading skeleton, with no horizontal overflow                                                                                |
| Published content in Backoffice and media on production                      | Confirmed the article is published and all five document images are accessible anonymously                                                                       |

## Rollout

Ha Corely's public site is disabled. The production public CMS API returns `Public:NotPublished`, and the current landing deployment returns 404 on both blog routes. Backoffice exposes a workspace-wide switch. Use the workspace publication API with the intended CMS-only module configuration and verify the public list and article responses before promotion. Stage the landing deployment with its scoped Vercel config and verify direct links on the target domains. No database migrations are needed.
