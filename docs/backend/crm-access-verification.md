# CRM access verification

## Scope and evidence

Inspected 2026-12-04 on the CRM dependency chain following a257af11. The source inventory covers
the composed CRM and CRM Mail controllers: 24 controller classes and 124 decorated HTTP
handlers (some decorators contain more than one route alias). This is a source inventory,
not 124 independently executed tests. The generic integration credential controller is also
included where CRM email settings use it. Other product domains and deployed ingress policy
are outside this audit.

The common authenticated path resolves the current account, tenant membership and selected
workspace membership before using current grants. Token role claims are not authority.
Both the request-context policy and effective-permission lookup now reject missing or inactive
accounts. Tools using the latter cannot retrieve data or execute after account deactivation.
The account lookup remains behind the Identity repository and accepts the caller's transaction.

Backend app enablement and operation grants are independent. Menu visibility and UI route guards
do not establish API authorization. Tenant-wide Deals, Leads, canonical identities, Accounts,
Activities and sequence definitions remain tenant-wide; selecting another workspace is not an
extra sales-record partition. Private mailbox consent, calendar sidecars, imports/exports,
favorites and follow-up policy scope remain explicit.

## Observed matrix

| Entry / data owner                   | Current authorization and scope                                                                                                                                                                                                                                                             |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Deals, pipelines, board and views    | Authenticated current context, CRM enablement, Deal read/manage; pipeline configuration and shared-view administration have separate grants. Cell edits validate approved fields/version and related-record access.                                                                         |
| People and Companies                 | CRM grants plus canonical Party customer read/manage. Merge adds its separate grant and uses the Party owner.                                                                                                                                                                               |
| Legacy Accounts                      | Read/detail/custom-attribute reads require both Deal and canonical customer read. Writes retain Deal/customer management. The same canonical Party identity is retained.                                                                                                                    |
| Activities, notes and timelines      | Activity read/manage plus explicit linked Deal/Lead or Party read; filtered lists and related-record projections enforce linked visibility. Private calendar sidecars are not part of generic activity reads.                                                                               |
| Legacy communication draft/log/queue | Activity management, tenant-scoped IDs and linked sales/customer read. Queue checks the stored links before mutation and takes its communication ID from the route. Queueing alone is not provider delivery.                                                                                |
| CRM AI HTTP and tools                | Current request grants and CRM AI settings; contextual analytics require Activity/Deal read. Server tools declare grants and are authorized again before execution. Reviewed operational tools also bind exact stored approvals and source freshness.                                       |
| Mailbox settings/read/send/share     | Separate mailbox-management, mail-read/send and Activity permissions; current approved members, pause/blocks, credential fingerprint and server-owned workspace. Sharing has explicit target authorization and confirmation.                                                                |
| Integration credentials              | Settings read/manage, authenticated current workspace, scoped CRUD, safe DTOs. This does not claim that local configuration checks prove live provider authentication.                                                                                                                      |
| Calendar                             | Calendar read/manage plus Activity and related-record rights; private sidecars remain current actor/workspace scoped.                                                                                                                                                                       |
| CSV jobs and downloads               | Explicit import/export grants, current account/workspace/app/grants at execution and retrieval; owned source/artifact access and retention/cleanup policies.                                                                                                                                |
| Sequence internal handlers           | Configured service credential, consistent tenant context, current CRM enablement, active enrollment and step/checkpoint identity. This is tenant-configured deterministic automation, not an actor-bound queued user command; revoking its creator alone does not cancel the stored policy. |
| Reviewed follow-up rule              | Explicit current user approval, actor/workspace scoped versioned policy, current owner's rights/account/app before each effect, current Deal source and duplicate-delivery checks.                                                                                                          |
| Generic communication callback       | Configured service credential is mandatory; header/body tenant hints must agree. Current CRM enablement is checked and the owning command is awaited.                                                                                                                                       |
| Resend inbound callback              | Required configured webhook secret, original raw body and SDK-verified Svix signature before any routing query. Recipient authority comes from exactly one active credentialed server configuration; conflicting hints, unknown/ambiguous recipients and disabled CRM are rejected.         |

The five handlers without user-grant decorators are the three sequence machine handlers and
two communication callbacks. They use the service or signed-provider boundaries above; they
are not anonymous CRM write APIs.

## Confirmed local failures corrected

1. A current token for an inactive account still returned CRM data while its memberships remained.
   Current Identity account checks now reject the request and deny tool permission snapshots.
2. A Deal-read-only role could retrieve canonical customer fields through legacy Account reads.
   Account list/detail/custom-attribute reads now require the canonical customer-read grant.
3. An Activity-manager-only role could queue a communication linked to unreadable records by ID.
   The queue action now reuses the stored-link access check; body input cannot replace its route ID.
4. Generic callbacks and an unconfigured Resend callback reached owning commands without
   authentication in the local HTTP fixture. Both now reject unauthenticated input.

The Resend SDK call also used incompatible argument names hidden by an unsafe cast. The current
call uses the installed typed API and has a positive signed-request test. Tenant-routing safeguards
were verified on that corrected path. A separate deployed cross-tenant exploit is not claimed.

## Configuration and compatibility

Existing callback URLs and payload shapes remain, but insecure acceptance is intentionally
removed. Operators using generic callbacks must authenticate their trusted adapter/gateway with
the configured WORKER_API_SERVICE_TOKEN in x-service-token. Tenant context may be provided by
x-tenant-id or the matching payload; conflicting legacy hints are rejected. An unconfigured
credential rejects requests rather than enabling a development bypass.

Resend inbound requires RESEND_WEBHOOK_SECRET and the unmodified signed raw body captured by
the existing API parser. The SDK handles signature age/validity. Only signed email.received events are accepted. Recipient matching is case
insensitive over configured from/reply-to addresses; no more than 100 extracted recipients are
accepted, with bounded text length, nesting and parsed structure. The Integrations owner performs the lookup and returns at most two distinct tenant
candidates so ambiguous configuration is rejected. A caller tenant ID or thread reference can
never choose the receiving tenant. Existing activity association happens only after that scope
is established. No provider send or live authentication test was performed.

## Coverage and limits

Meaningful local tests cover read/write profiles, stale tokens/grants, inactive accounts,
revoked/foreign workspace membership, foreign records, canonical customer access, callbacks,
signed raw input, current mailbox policy, sequence app/enrollment state and CSV job revocation.
SSO/CLI/host-bound navigation and People privacy regressions exercise the shared account check.
The task record contains actual commands, results and environment details.

This is not a universal audit of every cross-module adapter or historical write. Legacy Account
persistence still contains a Party join; this slice corrects its permission boundary without a
repository-wide persistence rewrite. Credential CRUD and older communication/sequence writes
retain pre-existing audit/transaction/recovery differences. Generic callbacks now use the
existing transactional command, audit and outbox with rollback/retry and ordering checks;
see [recovery behavior and historical limits](./crm-recovery.md).
Private mailbox delivery has its own tested receipt and transactional recording policy.

The targeted frontend permission, accessibility, upgrade and backup evidence is recorded in
[#628](../tasks/628-crm-hardening-completion.md). Do not equate this evidence, a draft PR, or an app manifest with production acceptance,
deployed protection, a comprehensive accessibility audit or a release authorization.
