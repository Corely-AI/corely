# 577 Remote Daily Work MCP

## Tracking and outcome

- [#577](https://github.com/Corely-AI/corely/issues/577) delivers the remote
  transport in [#573](https://github.com/Corely-AI/corely/issues/573).
- Branch `577-daily-work-remote-mcp`. Temporary PR base
  `577-mcp-prerequisites` contains Tasks [#574](https://github.com/Corely-AI/corely/issues/574)
  and delegated Identity [#575](https://github.com/Corely-AI/corely/issues/575).
  Retarget to `development` after both integrate and recheck the diff and tests.

## Reuse and implementation

The stateless HTTP adapter uses the scoped Identity verifier on each request.
Discovery preflights current Tasks access. Invocation uses the Tasks-owned
lookup and the same input and output contracts as the Backoffice adapter.
The endpoint is default-off and has its own switch, rate budget and metadata-only
request telemetry. See [pilot setup and support](../backend/remote-daily-work-mcp.md).

## Verification

- The Nest HTTP integration suite uses the external pinned TypeScript client,
  synthetic grant and Tasks seams, and raw protocol requests. Run
  `pnpm --dir services/api exec vitest run src/modules/remote-mcp/__tests__/remote-mcp-http.spec.ts`.
- Record end-to-end client and Docker validation results with the PR.

## UI/UX evidence

Protocol-only change. Backoffice consent and browser-tool controls are covered
by their owning tickets.
