# 576 Backoffice WebMCP task lookup

## Tracking and outcome

- Issue [#576](https://github.com/Corely-AI/corely/issues/576), part of
  [#573](https://github.com/Corely-AI/corely/issues/573), depends on
  [#574](https://github.com/Corely-AI/corely/issues/574).
- Branch `576-backoffice-webmcp`, initially stacked on `574-daily-work-tool-lookup`.
- An eligible Backoffice user can allow browser agents to read a bounded
  Daily Work summary for the active workspace.

## Implementation

The signed-in `/tasks` route supplies an optional control to the shared Daily
Work page. It uses the existing workspace provider and authenticated API client.
The native browser adapter advertises the shared tool descriptor. It binds
requests to the displayed workspace, validates inputs and responses, and aborts
registrations and calls when the workspace or route changes. Tool discovery needs
both pilot settings, server eligibility, native browser support, and user opt-in.

[Setup and disablement](../frontend/backoffice-webmcp.md)

## Verification

| Check                                                                                                               | Result and scope                                                                                                                                                                            |
| ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm exec vitest run --workspace vitest.workspace.ts apps/web/src/modules/tasks/daily-work-webmcp-opt-in.spec.tsx` | Six scenarios cover browser support, disabled or denied access, one registration, a pending registration after exit, a delayed response after workspace change, logout and permission loss. |
| `pnpm --filter @corely/web typecheck`                                                                               | Blocked by the existing invalid `knowledge.procedures` capability key in `request-form.tsx` at lines 297 and 312.                                                                           |

The native browser acceptance suite uses Chrome 158.0.8127.88 and the
`--enable-blink-features=WebMCP,WebMCPTesting` development flags. The suite tests
native DevTools Protocol discovery and invocation. It uses a synthetic HTTP
fixture to exercise permission changes and timing deterministically.

```sh
pnpm --filter @corely/contracts build
pnpm --filter @corely/vite-config build
pnpm --filter @corely/public-urls build
pnpm --dir apps/e2e exec playwright test --config playwright.backoffice-webmcp.config.ts
```
