# #1087 Move the student portal into app.corely.one and remove apps/portal

## Tracking and outcome

- Issue: [#1087](https://github.com/Corely-AI/corely/issues/1087). No parent or dependency.
- Branch and PR base: `1087-student-portal-web-app` into `development`.
- Goal: one web app. The portal is served at `https://app.corely.one/w/<workspace>/portal`.
- Not included: portal API routes, permissions, data, new portal features and the release.

## Plan and decisions

[Student and guardian portal](../frontend/student-portal.md) describes the result.

- The screens, session store and translations moved from `apps/portal`. The API is the same.
- The path is `/w/<workspace>/portal` because `apps/web` already uses `/w/<workspace>/` for public
  pages.
- The stored session names its workspace. Each workspace used to have its own origin and cookie. Now
  they share one, and a session must not open under another workspace's address.
- Invitation emails use `WEB_BASE_URL`, which production already sets to `https://app.corely.one`.
  `PORTAL_DOMAIN` and `PORTAL_URL` are no longer read.
- Small corrections during the move: the header says Corely instead of Kerniflow, a background image
  from a third-party host is gone, and a connection failure at sign-in shows the translated message.

## Verification

Windows 11, disposable PostgreSQL 17 with all migrations, API of this branch and the Vite server.

| Check                                                                   | Result                                                                                                           |
| ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `npx vitest run` in `apps/web`                                          | 415 passed                                                                                                       |
| `npx vitest run` in `packages/web-shared`                               | 156 passed                                                                                                       |
| `npx vitest run src/modules/portal src/shared/public` in `services/api` | 31 passed, including the portal database test                                                                    |
| `portal-materials.spec.ts` with Playwright, Chromium                    | 3 passed                                                                                                         |
| `node --test scripts/ci/frontend-policy.test.mjs`                       | 6 passed                                                                                                         |
| Web and API type checks, ESLint on changed code, `pnpm arch:check`      | Passed                                                                                                           |
| Web production build and `pnpm --filter @corely/web build:host`         | Passed                                                                                                           |
| Browser check of sign-in, wrong code, reload, other workspace, sign-out | Passed. Email delivery was off, so the stored code was replaced with a known one. 1280 px English, 390 px German |
| `pnpm docs:check`                                                       | The tool crashed on Windows (exit 3221225477). No `docs-site` file changed                                       |

The redirects are tested against the rules in `vercel.json`, not on Vercel.

## UI/UX evidence

[Sign-in](1087-assets/login-desktop-en.png) ·
[refused code](1087-assets/login-code-refused-en.png) ·
[dashboard](1087-assets/dashboard-desktop-en.png) ·
[dashboard on a phone, German](1087-assets/dashboard-phone-de.png) ·
[sign-in on a phone, German](1087-assets/login-phone-de.png)

## Impact and remaining work

- On 2027-01-02 the old hostnames returned `DEPLOYMENT_NOT_FOUND` and the `corely-portal` Vercel
  project did not exist. No hosting was left to delete.
- Release the web app before or together with the API, so that new invitations find the page.
- During the release assign `*.portal.corely.one` and `portal.corely.one` to the `corely-web`
  deployment. Until then old invitation links do not work.
- Students sign in again, because the old cookie belongs to the old hostname.
- **Open Schedule** on the dashboard had no action before the move and still has none.
