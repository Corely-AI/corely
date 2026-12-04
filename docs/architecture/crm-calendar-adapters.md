# Calendar adapter contract for review

Proposed follow-on design after #626. No provider path, architectural approval, user research
or production validation is implied by this source review.

Reuse Integrations for provider credentials, CRM Activities for neutral meeting records,
owner-scoped private calendar sidecars, and the API-hosted background/outbox runtime.
Do not duplicate Booking reservations or reuse mail OAuth permission as calendar consent.

1. Add provider-specific Google Calendar / Microsoft Outlook adapters behind a calendar port.
   Bind approved account/calendar identity, tenant/workspace, scopes, owner and credential version.
   Require renewed approval after rotation or scope expansion. Define disconnect/revoke behavior
   and retention before enabling retrieval.
2. Keep stable provider event UID, calendar ID, recurring-series UID, occurrence original-start
   instant and provider version separate from CRM IDs. Derive a deterministic occurrence key
   including tenant/workspace/account/calendar/series/original start. Store exception/cancellation
   tombstones; preserve provider timestamps and IANA zone/all-day date semantics.
3. Persist a bounded sync page and cursor/revision together with stale-page CAS. Treat invalid
   sync tokens as a reviewed bounded resync and deduplicate by provider occurrence identity/version.
   Do not drop cancellation checkpoints or resend invitations on replay.
4. Redact private titles, attendees, reasons, descriptions, conference URLs and provider payloads
   from shared timelines, search and AI context. Display only neutral availability there. Require
   explicit approved sharing through existing record commands, revalidating record rights.
5. Define create/update/cancel intent, optimistic provider version, idempotency and reconciliation
   for unknown outcomes. An approved local meeting does not automatically authorize external
   invitations. Keep manual meetings usable when provider consent or availability is absent.
6. Cover revoked users/connections, wrong workspace/calendar, duplicate pages, recurring exceptions,
   deleted occurrences, all-day dates, DST transitions, partial-page failure, retry exhaustion and
   disconnect with fake adapters plus disposable PostgreSQL/browser tests. Avoid live delivery.
7. Only then add provider onboarding and optional reminders through existing Notifications policy.
   Do not promote broader sequences, workflow builders or external webhook products implicitly.

The first adapter ticket must establish exact documented provider scopes, token/cursor lifetime,
rate/retry rules and payload contracts using current official provider documentation. This design
does not invent those facts before selecting an adapter and onboarding model.
