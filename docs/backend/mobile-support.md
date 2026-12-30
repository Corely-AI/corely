# Authenticated mobile support

Mobile integrations connect a signed-in product user to the existing Corely
customer-support queue. A pilot registration binds one product integration to
one existing tenant and workspace. Mobile conversations are separate from
anonymous web chats. Customers see messages they submitted and replies an
authorized operator published on their conversation.

## Registration and session lifecycle

Set `SUPPORT_MOBILE_INTEGRATION_REGISTRATION` on the Corely API only for an
approved test or private rollout. Its JSON fields are `id`, `tenantId`,
`workspaceId`, and `keyHash`. The ID is a lowercase slug. Generate a random
32-byte credential encoded as unpadded base64url and put the SHA-256 digest of
that encoded credential in Corely as lowercase hexadecimal. Store the original
credential in the product backend’s secret store. Keep both services on HTTPS
and omit authorization headers, message bodies, and session responses from
application and proxy logs.

Use the product’s existing authentication on its backend to resolve the
immutable account subject, unique product session ID, and session expiration.
Give each renewed login a new session ID. The backend exchanges its registration
credential for a short-lived access token at
`POST /public/support-mobile/{integration}/session`. Its JSON body contains
`subject`, `sessionId`, and `signedInUntil` (an ISO UTC timestamp). The backend
returns the access token and opaque account binding to the authenticated app
and keeps the original registration credential server-side.

Mobile access expires after at most 15 minutes or at the product session's
deadline, whichever occurs first. Refresh through the signed-in product
backend. A fresh exchange rotates the previous mobile access token for that
product session. Serialize refresh and session handoff on the product backend
so overlapping requests use the newest response. When logout or product
revocation occurs, the backend calls
`POST /public/support-mobile/{integration}/revoke` with its credential and
the `subject` and `sessionId`. Retry revocation if delivery fails. The mobile app
can also revoke its current session with `DELETE` on the session resource and its
mobile bearer and account binding. The app clears its session and visible history
on sign-out. After revocation, new requests are rejected. A request already
admitted with a valid token and matching account may complete under that account.
Rotating the registration hash invalidates mobile sessions issued with the
previous credential. Keep the integration ID and workspace mapping stable to
preserve owned conversation history. The same account keeps its opaque binding
across new product sessions and credential rotation.

## App behavior

Use `createMobileSupportClient` from `@corely/api-client` to check availability,
load and page through conversations, reply, and request access to a conversation
screenshot. The client pins the configured integration ID and returned account binding
and takes a session envelope from the signed-in product backend when it needs
a token. Customer requests include the returned binding in
`X-Corely-Mobile-Account`; the API checks it against the bearer before accessing
the conversation. Configure a normal support email or existing contact link that
remains available alongside the in-app entry point when support is paused,
unavailable, or the product backend cannot authorize the session.

Use `createMobileSupportOutbox` with protected, durable storage partitioned by
product account and integration. Keep pending messages and any screenshot
payloads in app-private storage, exclude them from analytics and backups, and
render only the active account's pending data. Persist an idempotency key before
each request and reuse it across restart, reconnection, and an ambiguous send
result. Acknowledge and remove a saved entry after the API confirms it. Present
queued status separately from delivered conversation history. Retain the queue
for its original account or let that account discard it. The outbox persists the
integration and account binding with each entry. A mismatch, including a token
refresh for another account during replay, stops delivery and retains saved
entries. Follow the platform's secure storage policies for mobile
credentials and keep tokens outside message storage.

## Synthetic reference journey

The [reference interface](../examples/mobile-support-reference/index.html)
uses a local fixture as the product backend. The test only mounts that fixture
in the dedicated `helpdesk_test_998` integration database run. Corely production
registration is opt-in and handled separately.

From the repository root, initialize the disposable PostgreSQL database,
apply checked-in migrations, and generate the Prisma client. For the browser
fixture, build the reference JavaScript, and use the exact same synthetic
control value in the API and Playwright shells.

```powershell
pnpm --dir services/api exec esbuild ../../docs/examples/mobile-support-reference/app.ts --bundle --platform=browser --target=chrome103 --alias:@corely/contracts=../../packages/contracts/src/index.ts --outfile=../../.local/mobile-reference.js
$env:HELPDESK_TEST_DATABASE_URL = 'postgresql://postgres@127.0.0.1:55998/helpdesk_test_998'
$env:OUTBOX_DISPATCH_DRIVER = 'disabled'
$env:HELPDESK_MOBILE_REFERENCE_BUNDLE = (Resolve-Path .local/mobile-reference.js).Path
$env:HELPDESK_MOBILE_REFERENCE_CONTROL_KEY = 'synthetic-998-ref-control'
pnpm --dir services/api exec vitest run --config vitest.config.ts src/modules/issues/__tests__/support-tickets.int.test.ts -t 'binds signed-in mobile'
```

In a separate shell, run the desktop journey against the fixture's loopback
listener. For Android Chrome on a disposable device or emulator, reverse TCP
55999 to the listener using ADB. Set `HELPDESK_MOBILE_REFERENCE_ANDROID_SERIAL`
to the disposable device serial before running the same command. Playwright
launches Chrome on the selected device.
Set `HELPDESK_MOBILE_REFERENCE_NARROW=true` to exercise a narrow viewport in desktop Chrome.
An optional `HELPDESK_MOBILE_REFERENCE_EVIDENCE` directory records synthetic
screenshots. After both runs, end the fixture explicitly.

```powershell
$env:HELPDESK_MOBILE_REFERENCE_CONTROL_KEY = 'synthetic-998-ref-control'
pnpm --dir apps/e2e exec playwright test --config playwright.mobile-support-reference.config.ts
Invoke-WebRequest -Method Post -Uri 'http://127.0.0.1:55999/fixture/done' -Headers @{'x-reference-control' = $env:HELPDESK_MOBILE_REFERENCE_CONTROL_KEY}
```
