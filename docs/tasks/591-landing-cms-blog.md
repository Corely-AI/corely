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

The review follow-up preserved existing CMS slugs. Chrome opened nine fixture links and directly loaded dotted and dot-only permalinks. The English loading status remained available with reduced motion enabled, and the skeleton stayed static. The permalink, public client, and CMS suites passed, including the HTTP lookup for a dot-only slug and its publication checks.

## Rollout

Ha Corely's public site is disabled. The production public CMS API returns `Public:NotPublished`, and the current landing deployment returns 404 on both blog routes. Backoffice exposes a workspace-wide switch.

1. Read and save the current `publicEnabled` and `publicModules` values for rollback. Record a missing `publicModules` field in the workspace response as the default policy. A workspace owner or admin can send this partial update to `PATCH /workspaces/{workspaceId}` for Ha Corely. The backend treats omitted module flags as enabled after the workspace becomes public.

   ```json
   {
     "publicEnabled": true,
     "publicModules": {
       "cms": true,
       "booking": false,
       "marketplace": false,
       "portfolio": false,
       "rentals": false
     }
   }
   ```

2. Read the workspace policy back with a fresh request. Verify the published list and article anonymously, then verify public module routes intended to stay closed still return a publication denial.
3. Stage the landing deployment with its scoped Vercel config and check the canonical permalink and temporary guide redirect on the target domains. The query-based lookup for dot-only CMS slugs requires the updated API. No migrations are needed.
4. On rollback, send the saved `publicEnabled` value and the saved module map together in `PATCH /workspaces/{workspaceId}`. If the previous map was null or absent, send `"publicModules": {}`. The workspace API accepts a boolean map and cannot restore a literal null. Omitting the field leaves the rollout map in place. An empty map restores the same public-access behavior as null because only explicit `false` entries block modules on a published workspace.
5. Read both fields back and verify the anonymous CMS list, article, and any other public routes checked before the rollout match their prior access. Keep the redirect temporary until the article permalink and rollback path have been verified.
