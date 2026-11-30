# 577 Remote Daily Work MCP

## Tracking and outcome

- [#577](https://github.com/Corely-AI/corely/issues/577) delivers the remote
  transport in [#573](https://github.com/Corely-AI/corely/issues/573).
- Branch `577-daily-work-remote-mcp`. Temporary PR base
  `577-mcp-prerequisites` contains Tasks [#574](https://github.com/Corely-AI/corely/issues/574)
  and delegated Identity [#575](https://github.com/Corely-AI/corely/issues/575).
  Retarget to `development` after both integrate and recheck the diff and tests.
- [Pull request #598](https://github.com/Corely-AI/corely/pull/598).

## Reuse and implementation

The stateless HTTP adapter uses the scoped Identity verifier on each request.
Discovery preflights current Tasks access. Invocation uses the Tasks-owned
lookup and the same input and output contracts as the Backoffice adapter.
The endpoint is default-off and has its own switch, rate budget and metadata-only
request telemetry. See [pilot setup and support](../backend/remote-daily-work-mcp.md).

## Verification

- The Nest HTTP integration suite passed all 17 checks. It uses the external
  pinned TypeScript client, synthetic grant and Tasks seams, and raw protocol
  requests. Run
  `pnpm --dir services/api exec vitest run src/modules/remote-mcp/__tests__/remote-mcp-http.spec.ts`.
- On November 29, 2026, the compiled API ran in Docker with the shared disposable
  PostgreSQL fixture and a loopback HTTPS proxy. Inspector 2.17.0 on Node 22.23.4
  and the standalone TypeScript SDK 2.4.0 client completed OAuth PKCE consent,
  negotiated MCP `2026-07-28`, discovered one tool and returned the same task
  fields and source link as authenticated Backoffice. Retrieval time was
  generated per request.
- After revocation, the TypeScript client's list and call requests both returned
  `401` with no task records. A Backoffice JWT received `401` and an untrusted
  Origin received `403`. With remote disabled, Backoffice lookup still worked.
  With the browser lookup disabled, the existing Inspector grant still worked.
- The synthetic run matched the expected result for both clients. Single-sample
  wall times were 57 ms for the Backoffice API lookup, 98 ms for the TypeScript
  tool call and 873 ms for the Inspector call including CLI startup. The
  timed manual UI lookup baseline remains a pilot measure.
- Staged formatting and lint passed. The repository-wide architecture check
  reports existing Prisma-access violations outside these changes. The full
  pre-push suite stopped when the API-only install could not load Public Web's
  Tailwind dependency. The documented hook opt-out was used for the pilot branch
  push.

## UI/UX evidence

Protocol-only change. Backoffice consent and browser-tool controls are covered
by their owning tickets.
