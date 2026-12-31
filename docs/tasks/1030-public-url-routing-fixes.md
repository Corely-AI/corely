# #1030 Public URL and routing fixes

## Tracking and outcome

- [Issue #1030](https://github.com/Corely-AI/corely/issues/1030) follows the website consolidation in [#1026](https://github.com/Corely-AI/corely/issues/1026).
- Branch `1030-public-url-routing-fixes` targets `development`.
- Restore workspace-subdomain defaults for existing Booking and Rental links. Resolve website links to the current loopback origin when using a locally built Backoffice host without a website URL override.
- Route connected-domain traffic using the HTTP host even when Next provides its listener address as the request URL. Keep public assets and verification files accessible, and serve file-like page paths through the website renderer.

## Verification

| Check                                                                  | Result and limits                                                                                                                                                                                                  |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Focused Vitest suites                                                  | 50 passed. Coverage includes URL defaults and overrides, host routing, legacy redirect, CMS, templates, SSO, signing, and API base URL behavior.                                                                   |
| `pnpm arch:check`                                                      | Passed.                                                                                                                                                                                                            |
| `pnpm build:web-host` and final `pnpm --filter @corely/web build:host` | Passed. The final Next build used a loopback API fixture.                                                                                                                                                          |
| Chromium against local Next development host and Docker API fixture    | A connected domain rendered `/calendar.v2`, a missing verification file returned 404, a legacy site image loaded, and Backoffice sign-in rendered. The command runner blocked the separate local next start check. |

## UI evidence

The connected website used synthetic copy with the existing public template assets. The checks ran in Chromium with an English browser at [1440 × 900](1030-assets/connected-site-desktop.jpg) and [390 × 844](1030-assets/connected-site-phone.jpg). The fixes change routing and generated links.

## Impact

No schema, credential, email, or deployment changes. The test did not require a customer website, production settings, or a production API.
