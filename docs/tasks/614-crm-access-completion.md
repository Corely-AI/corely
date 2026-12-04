# 614 — Complete CRM access verification

Parent #611. Branch `614-crm-access-completion`, temporary base
`627-crm-operational-insights` at a257af11 (#652).

This follow-up completes the broader access verification around the prior related-record slice
(#636), sequence execution (#632), and the later mailbox/calendar/import/export/report policies.
It does not replace those PRs or move their branch heads, which would create dependency cycles.

## Implementation steps

1. Inventory owning HTTP routes, public tools and background commands. Distinguish tenant-wide
   sales records from workspace-specific consent, rule, calendar and job authority.
2. Reproduce the legacy communication queue gap using a real database: Activity management alone
   must not queue a communication linked to a Deal/customer the actor cannot read.
3. Reuse the existing related-record authorization before queueing. Keep route IDs authoritative.
4. Verify allowed profiles, revoked grants on existing sessions, disabled CRM, foreign records,
   current workspace membership, write denial and mailbox/integration scope. Consolidate existing
   tool/background evidence without claiming universal security or audit coverage.
5. Record the observed permission matrix and remaining operational limitations. Backend-only
   changes need no new UI captures; existing UI denied states remain available.

## Confirmed corrections

The initial PostgreSQL regression reproduced the queue authorization failure (201 rather than
403). The expanded fixture also reproduced canonical Account reads without customer-read rights
and an inactive account's still-valid token returning data (200 rather than 403). Those five
surface cases passed after the fixes; the final combined run additionally restores full grants
before disabling CRM so the app check is independently exercised.

Two isolated HTTP cases reproduced generic and unconfigured Resend callbacks reaching commands
without authentication (201 rather than 401). The callback path now requires a configured
service credential or the actual typed SDK verification of signed raw provider input.
Recipient routing moved behind the Integrations public service/owning repository, with ambiguity
and caller-selector checks. The corrected signature path has positive and negative tests.

Identity's current-account lookup was added to the shared request and permission policies.
Constructor updates in existing SSO/People/Tasks/Sign fixtures pass the existing user repository;
four isolated unit fixtures use an explicit synthetic active-user lookup. No production bypass
or optional authentication dependency was introduced.

## Verification so far

- Five CRM surface PostgreSQL cases passed (60.17s).
- 52 policy/HTTP unit cases passed (19.87s), including current-account tool denial,
  existing operational permissions, workspace authority, bootstrap and private retrieval.
- 69 SSO/CLI/host-bound navigation/People privacy cases across nine PostgreSQL suites passed
  (59.09s). Created only disposable local corely_384_crm614 and applied all 13 checked-in
  migrations; no schema push or remote database operation.
- Seven callback HTTP cases passed (17.64s), using actual local signature verification and fake
  owning commands, with missing/expired/invalid signatures, tenant conflicts, unsupported event
  types and bounded recipient parsing. No live provider call.
- API build/typecheck passed after the webhook changes. Architecture findings remain the same
  53 entries as the prerequisite, verified by comparison.
- Combined CRM/mailbox/CSV/sequence/recipient-routing run: 26 PostgreSQL cases across seven
  suites passed (209.13s), including the independently restored-grant disabled-app checks.
- Rebuilt/restarted the task-owned Docker API. Both unsigned callback routes returned 401 through
  the actual running API. The existing mailbox/calendar and operational-report Chromium journeys
  passed together (2 tests, 1.1m), preserving the branded flows across locales/themes/viewports.

See [CRM access verification](../backend/crm-access-verification.md) for the concrete permission
matrix, corrected failures, configuration compatibility and explicit legacy limits. The source
inventory contains 24 composed controller classes and 124 decorated handlers; this is not a
claim that every handler has an independent runtime test.

Backend-only change: no layout or new frontend interaction is introduced. Existing Account roles
now need canonical customer read; final frontend denied-state messaging is part of #628.
No provider, deployment, merge or remote database change was performed.
