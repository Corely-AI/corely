# 575 · Authorize and revoke workspace-scoped MCP access

## Tracking and outcome

- Issue [#575](https://github.com/Corely-AI/corely/issues/575) under
  [#573](https://github.com/Corely-AI/corely/issues/573). The remote transport in
  [#577](https://github.com/Corely-AI/corely/issues/577) consumes this Identity API.
- Branch `575-mcp-workspace-grants`, target `development`.
- Corely's Backoffice account can consent for one server-verified workspace and
  later revoke the client under Settings. Remote grants authorize only Daily Work
  task reads.

## Reuse and design

Reuse existing Identity sessions, account authority, workspace membership and
permission checks, extension KV, advisory transaction lock and audit. The
[pilot configuration](../backend/remote-mcp-authorization.md) records client and
issuer bindings, exact callbacks, expiry and independent disablement.

Use the existing signed-in Backoffice surface for consent and revocation. The
server binds the review to the user and workspace before accepting consent.
Neither the redirect URL nor the browser can supply a delegated actor identity.

## Verification

The checked-in migrations applied to disposable Docker PostgreSQL. The Docker
API test process passed 32 checks in `remote-mcp-oauth.int.test.ts`,
`sso-session-transport.int.test.ts` and `cli-agent-grants.int.test.ts`, including
real cookie-based Backoffice sessions.

The Backoffice browser check exercised real HTTPS authorization, PKCE exchange
and revocation against the Docker-backed Identity fixture. It used synthetic
data for the surrounding Backoffice bootstrap and a local client callback.

## UI evidence

Signed-in workspace member in Chromium 143.0.7499.4, English. Keyboard Tab
and Enter approved the request. Removing task-read permission disabled approval,
and Deny returned a rejected authorization to the client. Escape dismissed the
revocation confirmation. Confirming it removed the connection from the workspace.

- [Desktop consent and focus, 1280 × 800](assets/575-mcp/consent-desktop.png)
- [Permission denied on phone, 390 × 844](assets/575-mcp/denied-mobile.png)
- [Phone revocation confirmation, 390 × 844](assets/575-mcp/revoke-mobile.png)

## Impact

This is an opt-in issuer and does not include the MCP protocol endpoint. The
remote transport and client interoperability checks are tracked in #577.
