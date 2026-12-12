# 728 Publish Corely CLI on npm

## Tracking and outcome

- [Issue #728](https://github.com/Corely-AI/corely/issues/728) follows CLI packaging and sign-in in #469 and #468.
- Branch `728-publish-corely-cli-npm` targets `development` at `b1a979ae8`. The pull request links to #728.
- Target release is `corely-cli@0.1.0` on the public npm registry. Acceptance includes installation by name after publication.

## Reuse and implementation

Keep the existing `corely` executable, tsdown bundle and external runtime dependencies. The unscoped CLI package targets the public npm registry, links to the source repository, and ships its own README. The build copies the repository license into the distributable so it ships with the bundle.

The [CLI guide](../backend/corely-cli.md#publish-a-release-to-npm) documents the manual release and verification steps. Server deployments, authentication changes, database changes and release automation are outside scope.

## Verification

| Check                                                                       | Result                                                                                                                                                        |
| --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Frozen filtered install, contracts and CLI builds, CLI typecheck            | Passed on Windows with Node.js 22.21.1 and pnpm 10.26.0.                                                                                                      |
| `pnpm exec tsx --test apps/cli/src/crm-import-commands.test.ts`             | Both CLI tests passed.                                                                                                                                        |
| Pack and inspect the tarball                                                | Included the executable, README, repository metadata and a byte-for-byte copy of the repository license. The two runtime dependencies are available from npm. |
| Clean global tarball install and run `corely --version` and `corely --help` | Passed on Windows and in Docker using `node:22.19.0-bookworm-slim`.                                                                                           |
| `npm publish ./corely-cli-0.1.0.tgz --dry-run`                              | Passed. Registry publish access requires separate verification.                                                                                               |

The monorepo pre-push suite stopped at Website Runtime's PostCSS configuration because the filtered CLI install does not include Tailwind CSS. Draft publication uses the hook's documented `HUSKY=0` override with the scoped checks above.

## UI/UX evidence

Packaging and documentation only. The installed command prints the existing help and version on both test platforms.

## Release status

Published [`corely-cli@0.1.0`](https://www.npmjs.com/package/corely-cli/v/0.1.0) on 12 December 2026 from source commit `0fe4fcf7889693102acd6e19eb2651a5fb0c6ca8`. The public registry returned the expected SHA-512 integrity.

```text
sha512-FDNGspSqP+u0rvKXP0Dmmv/glMtHI+LDWWLcXjPtefV3c9p9lpVjFpk1mGLViMx8VM97J2JeqGRi5uQPIxVWWw==
```

Clean installs with `npm install --global corely-cli` on Windows and in Docker using `node:22.19.0-bookworm-slim` both reported version `0.1.0` and printed CLI help.
