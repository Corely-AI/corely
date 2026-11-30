# Remote MCP authorization pilot

[MCP-02](https://github.com/Corely-AI/corely/issues/575) adds an OAuth grant for the
Remote MCP resource. A signed-in Backoffice user can approve read-only Daily Work
summaries for one workspace and one approved client. The [MCP transport](https://github.com/Corely-AI/corely/issues/577)
uses this grant and checks the current Tasks permissions, entitlement and record visibility.

## Client and issuer

Corely Identity supplies a dedicated OAuth issuer on the API origin. Backoffice
consent uses the existing signed-in account and active workspace. Identity checks
the current account and team/workspace memberships on protected requests. Browser
sessions, ordinary API tokens and CLI grants retain their existing scope.

The pilot uses statically approved public clients, authorization code with S256 PKCE,
exact redirect URIs, resource binding and the `tasks.read` scope. Local loopback
callbacks must use the registered `127.0.0.1` address, port and path. The
authorization response includes the issuer identifier and echoes the client state.
One-time authorization codes expire in 60 seconds. Access tokens expire in one hour;
clients can reconnect through a new consent flow. The pilot has no refresh grant.

| Setting                                         | Pilot value                                                                                           |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Resource                                        | `https://<api-host>/mcp`                                                                              |
| Resource metadata                               | `/.well-known/oauth-protected-resource/mcp`                                                           |
| Issuer                                          | `https://<api-host>/oauth/mcp`                                                                        |
| Issuer metadata                                 | `/.well-known/oauth-authorization-server/oauth/mcp`                                                   |
| Approved registration for isolated verification | MCP Inspector 2.17.0 with `corely-pilot-inspector` and `http://127.0.0.1:6276/oauth/callback`         |
| Second isolated registration                    | TypeScript MCP client 2.4.0 with `corely-pilot-typescript` and `http://127.0.0.1:6277/oauth/callback` |

The pinned clients support an approved client ID and exact loopback URL. Corely
SSO's first-party session handoff and CLI agent grants don't provide the resource
and client binding the MCP OAuth flow requires. The narrow issuer reuses Identity
authentication, account and membership checks, the grant transaction lock,
cryptography and audit. It stores tenant-scoped grant data and credential hashes in
the existing extension KV. There is no schema migration. Client ID Metadata
Documents, dynamic client registration and other OAuth grant types are outside the
pilot.

[MCP authorization](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization)
· [MCP Inspector](https://modelcontextprotocol.io/docs/2026-07-28/tools/inspector)
· [Corely host sessions](host-sessions.md) · [CLI agent grants](corely-cli.md#agent-grants)

## Configuration and disablement

Configure the issuer only on an approved isolated API/Backoffice environment.

- Set `CORELY_REMOTE_MCP_GRANTS_ENABLED=true` and the exact HTTPS origins
  `CORELY_REMOTE_MCP_API_ORIGIN` and `CORELY_REMOTE_MCP_BACKOFFICE_ORIGIN`.
- Set `CORELY_REMOTE_MCP_CLIENTS` to an array of registered `id`, `name` and
  `redirectUris` entries. Keep the client IDs and callbacks scoped to this pilot.
- Bind `CORELY_REMOTE_MCP_SECRET` to a dedicated 32-byte hex secret. Instances of
  the issuer and resource share it and the same application environment.
- Route the two metadata paths and the issuer endpoints to the API. Route
  `/settings/mcp-connections` to the existing Backoffice app. Keep OAuth query
  strings, request bodies, credentials and redirect locations out of ingress logs.
- Approve while the intended workspace is active. To revoke, open **Settings**,
  select **MCP connections**, and use **Revoke access** on the connection. Grants
  are private to the issuing account and visible within their selected workspace.

Set `CORELY_REMOTE_MCP_GRANTS_ENABLED=false` to disable metadata, issuance,
and credential verification. If the service is later re-enabled with the same key,
unexpired grants become usable again unless they were revoked. Rotate the MCP
secret before re-enabling to invalidate all earlier credentials and consent requests.
After a secret rotation or issuer origin change, earlier grants disappear from
MCP connections. Users can reconnect their clients to grant access again.
The grant issuer setting is independent from WebMCP's Backoffice pilot setting.

## Verification

Run with a local disposable Docker PostgreSQL database prepared from the checked-in
migrations. The [SSO fixture](sso.md#reproduce-isolated-checks) enforces the database
name and loopback host.

```sh
SSO_TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:55475/corely_384_mcp575 OUTBOX_DISPATCH_DRIVER=disabled \
  pnpm --dir services/api exec vitest run --config vitest.config.ts \
  src/modules/identity/__tests__/remote-mcp-oauth.int.test.ts
```

Use the [task record](../tasks/575-mcp-workspace-grants.md) for observed checks and
remaining interoperability evidence. The authorization fixture exercises HTTP
discovery, consent, code exchange and revocation in isolation. Full client-to-tool
verification belongs to MCP-04.
