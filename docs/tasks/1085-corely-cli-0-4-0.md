# 1085 Prepare corely-cli 0.4.0

- Issue: [#1085](https://github.com/Corely-AI/corely/issues/1085).
- Branch and PR base: `1085-corely-cli-0-4-0`, cut from `development` at `26b7cafce`.
- Goal: the commands merged since 0.3.0 can be published to npm.
- Scope exclusions: publishing, and any command, API or dependency change.

## What 0.4.0 adds

npm published 0.3.0 on 2026-12-26. Commands merged after that, all still numbered 0.3.0 in the
source:

- classes and students (#1080, #1081)
- finance inbox, document routing, register, supporting documents and payment batches
- sending a saved CRM email draft
- scheduled support agents, which an instance must enable

The README and the [CLI guide](../backend/corely-cli.md) now say which commands need 0.4.0.

## Verification

Node 22.21.1 on Windows.

| Check                                            | Result                                                                                      |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------- |
| `pnpm exec tsx --test "apps/cli/src/*.test.ts"`  | 92 passed                                                                                   |
| `pnpm --filter corely-cli typecheck` and `build` | Passed                                                                                      |
| `pnpm --filter corely-cli pack`                  | Program, README, license and `package.json` only                                            |
| Packed file installed outside the repository     | Reports 0.4.0. Classes, finance and CRM mailbox help work. An unknown command exits with 2. |

Not run: `npm publish`, its dry run, and a signed-in session with the packed CLI.

## Before publishing

- Production runs the API and ingress for these commands since release
  [#1084](https://github.com/Corely-AI/corely/issues/1084).
- Class commands need the Classes app enabled for the organization. Student commands need the
  Parties app.
- Follow [Publish a release to npm](../backend/corely-cli.md#publish-a-release-to-npm). npm never
  accepts the same version twice.
