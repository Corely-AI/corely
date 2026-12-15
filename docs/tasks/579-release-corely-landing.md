# Release the refreshed Corely landing page

## Tracking and outcome

- [Issue #579](https://github.com/Corely-AI/corely/issues/579)
- Branch `579-release-corely-landing` targets `main` for the production release. `main` and `development` had identical trees when the branch was created.
- Replace the public homepage, add the three Fieldnotes guides, and deliver basic marketing-site privacy and terms pages. Preserve the existing marketing routes.
- Scope is `corely.one` and its existing aliases. The API, Backoffice, database, and other Vercel projects are outside this release.

## Verification

The landing package build and typecheck passed. Desktop and mobile Chromium checks covered the homepage, filters, workflow tabs, dialog focus, local brief download, guide URLs, and legal pages. Both legal routes were also tested through their homepage footer links. The old `C` overlay is absent from the supplied Corely logo. The detailed visual evidence is linked from the PR.

## Vercel release

These settings describe the original release. For current project settings and commands, use the [landing release procedure](../../apps/landing/README.md#vercel-releases).

- Existing target `soloroute/corely-landing` serves `corely.one` and `www.corely.one`. The project uses the repository root, pnpm workspace build, and `apps/landing/dist` output.
- Use the release skill after the source is on `main`. Deploy from a clean copy of the verified commit, with `--local-config apps/landing/vercel.json` so the root project uses the landing route definitions. Stage the production deployment with `--skip-domain` and verify the homepage and direct routes before promotion.
- The production deployment observed during preparation was `dpl_8bHwb2GM6r6ZuHUrtyfofcXtUtZ3`. Capture the current deployment again immediately before promotion for rollback.
- This release has no migrations. The privacy and terms pages cover the marketing site. The legal operator and production retention settings have yet to be verified.
