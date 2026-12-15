# Keep landing routes intact after a push to main

[Issue #756](https://github.com/Corely-AI/corely/issues/756) follows [release #755](https://github.com/Corely-AI/corely/issues/755). Branch `756-landing-vercel-routing` targets `development`. The [landing runbook](../../apps/landing/README.md#vercel-releases) describes the live project settings.

## Cause and correction

The [Git build](https://vercel.com/soloroute/corely-landing/6bz39joVS1irG31pG2CArrxDbe2x) of `d2083c842` served the homepage but returned 404 for `/blog`, `/vi/so-tay` and `/vi/corely-office`. The Vercel project looked in the repository root, missing both the routing rules and the Git deployment setting in [apps/landing/vercel.json](../../apps/landing/vercel.json). The previous manual release supplied the file explicitly.

Changed only `soloroute/corely-landing` to use root `apps/landing`, output `dist` and manual production domain assignment. Kept the Git link, workspace access, installation and build commands. This avoids applying landing rewrites to other projects. The repository changes document the operational fix and leave the interface unchanged.

## Verification and rollback

Staged the same commit using `vercel deploy --prod --skip-domain` without a local configuration override. The [staged build](https://vercel.com/soloroute/corely-landing/8tWJUYajmTMbinCV2u3wvZNkR7M4) discovered the handbook and blog rules. No test commit was pushed to `main`. Check the next normal merge for Git-trigger behavior.

On the staged build, Chromium verified the headings on direct load and refresh of 11 pages, including all three previously failing URLs. The handbook feed, article and backlink worked at 390 px, and the blog index and both articles loaded at 1440 px. HTTP checks confirmed five Office and handbook redirects (308), the temporary guide redirect (307) and the handbook PNG (200).

Both public domains stayed on the [verified release](https://vercel.com/soloroute/corely-landing/AcWurupujdL2WJZqKK2Yo7pCuxGj). If the build root needs to be reverted, restore the repository root and `apps/landing/dist` together, leave domain assignment manual and supply `--local-config apps/landing/vercel.json` when staging.
