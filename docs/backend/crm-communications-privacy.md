# CRM communications and calendar privacy

Current implementation for #626; this is not evidence of live provider delivery.

## Ownership and access

CRM Mail owns mailbox messages/checkpoints and private access policies. Integrations owns
encrypted credentials and provider clients. CRM owns record links, shared communication
activities and MEETING activities. Small policy, receipt and private-calendar records use
existing extension storage; no new schema or tables are required. Booking remains authoritative
for reservations and resources.

Every mailbox command requires authenticated current account, membership, workspace, CRM
enablement and the relevant permissions. Mailbox creation/configuration requires
`crm.mailboxes.manage`; credential configuration separately requires
`settings.integrations.manage` (listing permits read or manage). Submitted workspace selectors
must match trusted context. Read/send grants are explicit active workspace members, in addition
to `crm.mail.read` / `crm.mail.send`; sending/sharing also requires activity management.
Changing credential/configuration/status invalidates mailbox approval through a fingerprint.
The fingerprint is opaque and contains no secret. Configuration checking is local validation,
not a provider authentication or sender-ownership check.

Each tenant sends with its own mail connections. The one exception is the Corely operator
tenant, named by `CORELY_TENANT_ID`: its Resend connection may set
`config.credentials = "corely_platform"` to send with the API's own `RESEND_API_KEY` (sender
defaults to `RESEND_FROM`, reply-to to `RESEND_REPLY_TO`) instead of a stored key. Integrations
rejects that setting for any other tenant when a connection is created or updated, and again on
every send and connection check, so a connection left behind after `CORELY_TENANT_ID` changes
cannot reach Corely's key. Such connections store no secret. Inbound reply routing
(`findResendRecipientTenants`) still considers only connections with a stored key.

## Connecting Gmail and Microsoft 365

A tenant connects its own Gmail or Microsoft 365 account by signing in (OAuth 2.0 authorization
code with PKCE). Resend keeps using a tenant API key (or, for the Corely tenant only, Corely's
own configuration); neither path changed.

1. CRM Email Settings calls `POST /integrations/oauth/:kind/start` (`google_gmail` or
   `microsoft_graph_mail`) with `{ workspaceId, connectionId?, browserBinding }`. It requires
   `settings.integrations.manage` and the caller's current workspace. Before calling, the tab
   keeps a random value in `sessionStorage` and sends only its SHA-256 as `browserBinding`. The
   Backoffice sends a bearer token, which a browser redirect cannot carry, so the route returns
   the consent URL and the page navigates to it. `connectionId` is sent only to reconnect a
   connection that is active or `invalid`; after a disconnect any account may sign in. Scopes:
   Gmail `gmail.send` only; Microsoft Graph `Mail.Send`, `Mail.Read`, `User.Read` and
   `offline_access`; both also `openid email`. Google is asked for offline access with
   fresh consent so that it returns a refresh token.
2. The `state` parameter is sealed with AES-256-GCM under a key derived from
   `INTEGRATIONS_SECRET_KEY` (falling back to `JWT_SECRET`) with its own label. It binds the flow
   to tenant, workspace, user, provider and browser binding, records when it was issued, expires
   after ten minutes and carries the PKCE verifier, which therefore never appears in readable
   form in the browser.
3. `GET /integrations/oauth/:kind/callback` is public and carries no session. It checks the
   sealed state, then returns the browser to
   `WEB_BASE_URL/crm/settings/email?mailOauthTicket=<ticket>&mailProvider=<kind>`, where the
   ticket seals the state and authorization code (five minutes). Denial and invalid state return
   `?mailOauth=<result>` instead. Nothing is exchanged or stored here.
4. The page posts `{ workspaceId, ticket, browserProof }` to
   `POST /integrations/oauth/:kind/complete` (`settings.integrations.manage`). The code is
   exchanged only when the signed-in caller is the user who started the flow, in the same tenant
   and workspace, and `browserProof` hashes to the state's binding; otherwise the result is
   `session_mismatch`. A consent link forwarded to someone else therefore cannot store their
   mailbox in the starter's workspace. The route then requires the scopes above (for Gmail, only send) and a
   refresh token and reads the account address from Google's userinfo or Graph `/me`. Access
   token, refresh token, expiry, granted scopes and the new credential ID are stored encrypted
   through `IntegrationSecretsService`; the config records `accountAddress`, the same
   `oauthCredentialId`, `oauthConnectedAt` and `oauthScopes`. Signing in again with the same
   address updates that connection; reconnecting a connection with a different account is
   refused (`account_mismatch`). A sign-in started before the connection was last disconnected
   is refused (`expired`), and the update applies only to the row version it read, so a
   disconnect or edit committed meanwhile wins (`failed`). The connection and an
   `integrations.mail_oauth.connected` audit entry are written in one transaction. The response
   carries the result code (`connected`, `denied`, `expired`, `forbidden`, `missing_scope`,
   `account_mismatch`, `session_mismatch`, `failed`) and the stored connection ID, which the page
   selects for mailbox setup. Codes are single use, so a replayed ticket fails without creating
   anything.
5. Before every Gmail / Graph send or sync, Integrations refreshes an access token that expires
   within two minutes. The new tokens replace the stored secret with a compare-and-set on the
   previous ciphertext, so concurrent refreshes do not overwrite each other and a refresh never
   undoes a reconnect. Only tokens whose embedded credential ID matches the connection's
   `oauthCredentialId` are refreshed; any other secret is used as entered. After the refresh the
   connection is read again, and a connection disabled or changed meanwhile is not used. When the
   provider answers `invalid_grant` (consent revoked, password reset, refresh token expired) the
   connection is marked `invalid` and the request fails with `Integrations:ReconnectRequired`;
   other provider errors fail the request and leave the connection active. A send that fails
   before the message reaches the provider (for example a failed refresh) leaves its delivery
   receipt `PREPARED`, so it can be retried under the same idempotency key; only a failure after
   submission makes it `UNCERTAIN`.
6. `POST /integrations/oauth/connections/:id/disconnect` (`settings.integrations.manage`) deletes
   the stored tokens, sets the connection to `disabled`, removes the credential ID, records
   `oauthDisconnectedAt` and writes an `integrations.mail_oauth.disconnected` audit entry.
   Corely does not call the provider's revocation endpoint; users can also revoke access in
   their Google or Microsoft account.

**Gmail only sends.** Google's review of the OAuth app did not accept `gmail.readonly`, so
Gmail accounts connected by signing in are never read
(`mailConnectionReadsInbox` in `mail-oauth-credentials.ts`). Mailbox sync is refused before any
Google request, also for accounts that granted read access earlier. Replies and bounces stay in
Gmail. The CRM hides "Sync messages", and `readsInbox` is `false` in the mailbox list. An access
token entered by hand through the generic connection API comes from the tenant's own Google app
and keeps sync.

The sign-in keys (`accountAddress`, `oauthCredentialId`, `oauthConnectedAt`, `oauthScopes`,
`oauthDisconnectedAt`) are written only by this flow: the generic connection create and update
routes ignore them in requests and keep the stored values. The generic update also writes only
over the row it read (same `updatedAt`, status, encrypted secret and config, since two writes can
share a millisecond) and answers `409` otherwise, so it cannot bring back tokens that a refresh or
disconnect replaced.

**Refresh and mailbox approval.** A mailbox policy is bound to the connection fingerprint
(`IntegrationConnectionResolverService.fingerprint`). For connections made by signing in (config
has `oauthCredentialId`) the fingerprint leaves out the encrypted secret, because it changes on
every automatic refresh, and covers the credential ID instead. A token refresh therefore keeps
mailbox approval. Signing in again (a new credential ID), disconnecting, a revoked consent (status
`invalid`), any config change, or a secret entered by hand through the generic connection API
(which drops the credential ID) changes the fingerprint, and mailbox owners must review access
again. Connections without a credential ID, including hand-entered OAuth tokens and Resend, keep
the previous rule: any secret change voids approval. Hand-entered tokens are never refreshed.

Configuration: `GOOGLE_MAIL_OAUTH_CLIENT_ID` / `_CLIENT_SECRET` / `_REDIRECT_URI` and
`MICROSOFT_MAIL_OAUTH_CLIENT_ID` / `_CLIENT_SECRET` / `_REDIRECT_URI` / `_TENANT` (see
`.env.example`). A provider is offered only when its client ID and secret are set
(`GET /integrations/oauth/providers`). Redirect URIs default to
`${API_BASE_URL}/integrations/oauth/<kind>/callback` and must be registered with the provider.
Tests use a fake provider behind an injected `fetch` and synthetic tokens; no live Google or
Microsoft consent has been exercised.

Missing approval and paused/revoked access deny provider paths. Blocked recipients apply to
To/Cc/Bcc. The stored date threshold filters retrieved messages before persistence; it does not
delete historical stored messages or claim to prevent upstream retrieval outside that period.

## CRM record outreach

Start an email from a lead, person, or deal to record accepted outreach on its timeline.
When the recipient matches a CRM contact, both timelines show the same activity. If contact
matching is ambiguous, select the recipient contact before approving the send. The record
selected by the sender supplies the lead or deal context. Mailbox-only sends and unrelated
synced messages remain under the existing mailbox and opt-in sharing policy.

The first accepted message to a New lead moves it to Contacted. Lead status changes are audited
with their actor, timestamp, reason and, for automation, source message. The Leads status filter
and CSV export include Contacted and Connected. A rep can also change the status directly.
Conversion still uses the dedicated conversion action.

Only mailbox readers can load the subject, sender, recipients or preview of a timeline email.
This also requires access to the linked CRM records in the originating workspace. A record
viewer without mailbox access sees the outreach activity and its confirmed state. Use Reply
on a received timeline message when the mailbox permits sending and the provider supplied a
reply identifier. Replies go through the existing review and send receipt. Schedule follow-up
creates a CRM task with a due date.

For an email to one recipient from an open lead, the lead owner can optionally set a no-reply
interval of 1–720 hours during compose and review. For an unassigned lead, the sender receives
the reminder. The interval starts at provider acceptance. A newer accepted send with a configured
interval replaces the pending reminder for the lead in that workspace.

A matched human reply, a tracked bounce, a recipient opt-out or suppression, or lead conversion
or disqualification cancels the pending reminder. At delivery time, Corely rechecks the lead,
owner access, and email permission before creating one in-app notification. Each reminder points
to the lead and contains no mailbox content. Resend reports bounces through the signed webhook.
A Gmail account connected by signing in cannot be checked for replies, so its reminders arrive
when due even if the contact answered; a sender can set one without mailbox read access.
Microsoft 365 reminders, and Gmail reminders on hand-entered tokens, require mailbox read access
and approved history that covers the send. When a reminder is due, Corely checks the approved mailbox for replies and structured
non-delivery reports received since the send. The scan uses a separate window from interactive
sync. It saves page progress in the next reminder job and schedules a delayed retry when the
mailbox is unavailable. After resuming, it also checks mail that arrived while the scan was
in progress. The notification waits for the full check to finish.

- **Resend:** Configure the signed CRM mail webhook at `POST /crm-mail/webhooks/resend` with
  `RESEND_WEBHOOK_SECRET`. Subscribe to sent, delivered and bounced events. To track replies,
  enable Resend Receiving for the mailbox address, use a tenant key with receiving access,
  give the mailbox policy owner read access, and subscribe to `email.received` at this same
  endpoint. The address must match one active connection and one mailbox. The webhook needs
  the outgoing Internet Message-ID from a sent or delivery event to match replies.
  Send-only connections continue to record acceptance and configured delivery events.
  See [Resend webhook message IDs](https://resend.com/changelog/message-id-for-sent-emails)
  and [receiving requirements](https://resend.com/docs/api-reference/emails/retrieve-received-email).
- **Gmail:** Accounts connected by signing in have no reply or bounce detection (see above). For
  a hand-entered token with read access, mailbox sync is needed for reply detection.
  Corely uses the reply header to find a unique sent message in the same mailbox and verifies
  that the reply came from an original recipient. Ambiguous references and messages marked as
  automated are skipped. A qualifying reply advances a Contacted lead to Connected. For a bounce,
  Corely reads the delivery report and uses the original Internet Message-ID to find the
  sent Gmail message in the same mailbox.
  See [Gmail message search](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/list).
- **Microsoft 365:** An approved Graph read connection and mailbox sync are needed for reply
  detection. For both replies and bounces, Corely finds the original Internet Message-ID directly
  in Sent Items and verifies the Corely outreach correlation header. For a bounce, Corely reads
  that identifier from the MIME report. Older sync checkpoints restart automatically with the
  headers needed for correlation.
  See [Graph message headers](https://learn.microsoft.com/en-us/graph/api/resources/message?view=graph-rest-1.0)
  and [Graph MIME retrieval](https://learn.microsoft.com/en-us/graph/api/message-get).

Gmail and Microsoft 365 mark the original outreach activity Failed when the report identifies
the same outbound message and a failed recipient. Delay notices, ambiguous reports and reports
without a usable message or recipient identifier leave the current state intact. The raw report
and diagnostic text stay out of CRM activity history and reminder notifications.

Mailbox sync keeps exact Gmail and Microsoft 365 outcome references with the private synced
message so send-recording recovery can apply them. Resend keeps a bounded set of pending reply
references for replay when a matching outbound event arrives. Replay rechecks mailbox access.

## Resend outreach engagement

For new CRM outreach reviews that use a Resend mailbox, Corely creates an HTML alternative for
plain-text messages and preserves their text version. Explicit HTTP and HTTPS links in the text
become links to the same destinations. Pending receipts keep the provider payload fingerprint
chosen at review so a retry uses the same content and idempotency key. Once the provider accepts
the email, the receipt uses the original input fingerprint for recording recovery. During a
rollback, keep a tracking-capable API available to finish sends with an unconfirmed HTML attempt.
Corely also reuses the originally issued one-click unsubscribe headers on Resend retries.

To receive engagement events, enable **Open Tracking** and **Click Tracking** for the sending
domain in Resend and subscribe the existing signed CRM mail webhook to `email.opened` and
`email.clicked`. Changes apply to future tracked sends. The contact timeline shows the first
tracked open, total open and click events, and up to ten recent clicks with their time and
destination hostname. The sent message's mailbox read policy also governs these details.

Corely counts each signed webhook event once. Delivery status continues to come from delivery
events. Engagement storage keeps event IDs, counts, timestamps and click hostnames. Email apps
and security scanners can affect these counts. [Resend open and click tracking](https://resend.com/blog/open-and-click-tracking)

## Review and durable send

`POST /crm/mailboxes/:id/review` creates a status-only receipt, scoped to tenant/workspace/
mailbox/current sender. `POST :id/send` requires explicit approval and an idempotency key.
The receipt stores a payload fingerprint and attempt/acknowledgement state, without email body,
subject or recipient list. The client must retain its identical draft and nonce for recovery.
Drafts are deliberately not persisted in browser storage.

A transaction commits intent before a provider call. A mailbox-specific advisory lock, receipt
version and lease reject concurrent attempts. Provider acknowledgement is committed before the
mailbox message is recorded. If message recording fails, the same request can finish it without
another provider call. Bcc and private provider checkpoints are removed from response projections.
Acknowledgement is not final delivery; outgoing records do not fabricate a delivery timestamp.

Resend receives a stable `Idempotency-Key`. A receipt permits at most three attempts and expires
23 hours after review, within the provider's documented 24-hour key lifetime. The payload and
approved connection must remain unchanged. Gmail and Graph do not automatically resend an
uncertain attempt. A stale sending lease is displayed as uncertain; users must reconcile the
provider mailbox before explicitly starting another message. No background fact handler sends
mail. Receipt status is available through `POST :id/delivery-status` with the original nonce.

Provider references: [Resend idempotency keys](https://resend.com/changelog/idempotency-keys)
and [Graph sendMail](https://learn.microsoft.com/en-us/graph/api/user-sendmail?view=graph-rest-1.0).
The Graph adapter accepts its empty 202 response without trying to parse JSON.
Tests use fake ports/fetch responses and synthetic credentials only.

## Synchronization and sharing

Thread/message upserts, opaque cursor and monotonically increasing sync revision commit in one
transaction under a mailbox advisory lock. Both prior cursor and revision must match. This covers
terminal null-to-null checkpoints as well as duplicate provider messages. Failed persistence
rolls back the entire checkpoint. Grants and credential identity are checked before/after
retrieval; provider adapters compare the expected fingerprint against the resolved credentials.

Mailbox retrieval does not automatically project inbox contents into CRM records or AI context.
Sharing requires mailbox sharing permission, current reader/activity rights, an explicit user
confirmation and current target record access. Only the displayed subject/preview is copied into
an existing CRM communication activity, through the owning module's public service. Bcc, raw
provider payloads and private message identifiers do not become audit/outbox payloads. Sharing
the same message with the same target reuses its command result; current rights are rechecked
before returning a cached result.

Mailbox setup/list queries are bounded to 100 candidates per workspace; accessible lists only
return approved current-user entries. Stored-message lists show the latest 50 rows. These screens
are not a complete historical mail client.

## Private manual calendar

`/crm/calendar` provides day/week/month range selection and an agenda with the shared date picker.
Meetings require a valid existing Party, Lead or Deal. Creation, editing and complete/cancel
transitions have version checks, idempotency, audit and transactional facts. Only the current
owner in the current workspace can retrieve private sidecars. Linked record rights are checked
again for reads and command replays.

Private title/body/location/attendee emails live in the owner-scoped extension sidecar.
The associated MEETING activity contains neutral `Busy` text and time bounds. Generic activity
creation cannot forge reserved calendar metadata; generic update/complete commands reject
calendar-managed entries. Timelines/search/AI receive no private sidecar retrieval path.
The sidecar and activity change together or roll back together. No invitations are sent.

Instants are normalized to UTC, with an IANA time zone retained on the meeting. The editor and
agenda explicitly identify the browser display time zone. Native local date/time editing converts
to instants; this does not implement a general recurrence or DST ambiguity editor. Ranges are
limited to 93 days / 200 returned meetings and individual duration to seven days. The calendar
uses private extension JSON filters; large-scale calendar indexing is not claimed.

## Existing paths and limits

Existing communication `send` commands only record a queued status and do not deliver through
a provider. Sequence `EMAIL_AUTO` steps previously fabricated SENT; they now prepare a DRAFT
with approval metadata, keeping the wire step type compatible. Manual sequence tasks remain.
Provider-backed sequence expansion is deferred until its deterministic consent policy and
delivery integration are reviewed.

The separately configured, signed legacy Resend inbound webhook remains an explicitly configured
server integration that can associate incoming messages with records. It rejects missing secrets,
requires a verified original raw body, and derives tenant authority from one active recipient
configuration through Integrations. Generic communication callbacks require the configured service
token and consistent tenant context. See [access verification](./crm-access-verification.md). It is not the private
mailbox sync path and has not been migrated into mailbox policies. OAuth sign-in covers Gmail
and Microsoft 365 mail only, not calendar onboarding. No additional provider,
live-authentication, recurrence, invitation delivery or external calendar synchronization is
claimed here. Notifications keeps its existing ownership; status facts do not duplicate its
delivery engine.
