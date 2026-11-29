# Remote Daily Work MCP pilot

The API can expose `POST /mcp` over MCP Streamable HTTP revision `2026-07-28`. An
approved client obtains a scoped bearer grant from a signed-in Backoffice member
for one workspace. The client can discover and call `daily_work_list_tasks`
while the member retains Tasks access.

The tool defaults to open tasks and accepts `{"status":"COMPLETED"}` for completed
tasks. It returns up to 10 task summaries, source links that open the tasks in
Backoffice, the time of retrieval and a truncation flag. Treat task titles as
untrusted record content.

## Set up an isolated test endpoint

1. Use disposable PostgreSQL and an HTTPS API and Backoffice with synthetic data.
   Set `WEB_BASE_URL` to the Backoffice origin so source links open that site.
2. Configure `CORELY_REMOTE_MCP_GRANTS_ENABLED=true`, the exact HTTPS
   `CORELY_REMOTE_MCP_API_ORIGIN` and `CORELY_REMOTE_MCP_BACKOFFICE_ORIGIN`,
   a dedicated `CORELY_REMOTE_MCP_SECRET`, and the approved static registrations
   in `CORELY_REMOTE_MCP_CLIENTS`. The protected resource is the configured API
   origin with path `/mcp`. Preserve that Host header at the HTTPS proxy.
   [Authorization configuration](./remote-mcp-authorization.md)
3. Enable Tasks and People for the test workspace. Use a test member who can
   read Tasks, create a synthetic open task they can see, then enable
   `CORELY_REMOTE_MCP_TRANSPORT_ENABLED=true` on the API.
4. Confirm that an unauthenticated `POST /mcp` returns `401` with
   `WWW-Authenticate` pointing to `/.well-known/oauth-protected-resource/mcp`.
   The metadata includes the specific resource, issuer and `tasks.read` scope.

## Connect and verify

The server pins `@modelcontextprotocol/server@2.4.0`. Use Inspector `2.17.0` with
Node `22.23.4+` on the Node 22 line. Register the Inspector as a public client
under a chosen static ID such as `corely-pilot-inspector` and approve the exact
redirect URI `http://127.0.0.1:6276/oauth/callback`.

```sh
npx @modelcontextprotocol/inspector@2.17.0 --cli https://api.example.test/mcp \
  --transport http --protocol-era modern --client-id corely-pilot-inspector \
  --method tools/list

npx @modelcontextprotocol/inspector@2.17.0 --cli https://api.example.test/mcp \
  --transport http --protocol-era modern --client-id corely-pilot-inspector \
  --method tools/call --tool-name daily_work_list_tasks
```

Approve the connection in the synthetic Backoffice workspace when prompted.
Discovery returns one read-only tool. Invocation should show the synthetic task
with its Backoffice link and retrieval time. Compare the task fields with the
Backoffice lookup on the same fixture. The retrieval times reflect their
respective requests. The independent TypeScript test client uses
`@modelcontextprotocol/client@2.4.0` and pins the same revision.

For the standalone TypeScript client, register `corely-pilot-typescript` with
`http://127.0.0.1:6277/oauth/callback`. Provide that client ID and redirect to
the SDK OAuth provider, persist the PKCE verifier and issuer discovery state,
and validate the callback before exchanging the code. Connect through
`StreamableHTTPClientTransport` with the resulting access token and pin
`2026-07-28` in the client's `versionNegotiation` options. Call
`client.listTools()` before `client.callTool({ name: "daily_work_list_tasks" })`.
[SDK OAuth guide](https://github.com/modelcontextprotocol/typescript-sdk/blob/v2.4.0/docs/clients/oauth.md)

## Disable and troubleshoot

- Revoke a single client under Backoffice **Settings → MCP connections** in the
  workspace that approved it. Subsequent discovery and calls using that grant
  receive `401`.
- Disable the endpoint by setting `CORELY_REMOTE_MCP_TRANSPORT_ENABLED=false`
  and restarting the API. Disable grant issuance with
  `CORELY_REMOTE_MCP_GRANTS_ENABLED=false`. The browser tool has its own
  `BACKOFFICE_WEBMCP_ENABLED` setting.
- Investigate `401` by checking the client's registered ID, exact redirect,
  protected-resource metadata, grant expiry and workspace membership. For
  empty tool discovery or denied calls, verify current Tasks permissions and
  Tasks and People enablement.
- A `403` before authorization indicates an HTTP Host or Origin mismatch.
  Requests are bounded to 8 KiB and five seconds. For `429`, respect
  `Retry-After`. The API allows 30 authenticated requests per tenant member in a
  fixed 60-second window across API instances.

## Pilot evidence

For each isolated test, record the client version, negotiated revision,
lookup result and elapsed time. Compare the result with a timed manual lookup in
the same synthetic workspace. Count successful lookups that match the fixture,
incorrect or empty results, and denied unauthorized attempts that returned zero
records. Use aggregate latency and outcome from `remote_mcp.request` events.
Keep tokens, authorization codes, task content, actor IDs and raw client logs
out of the evidence.

[MCP Streamable HTTP specification](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http) · [Inspector usage](https://modelcontextprotocol.io/docs/2026-07-28/tools/inspector)
