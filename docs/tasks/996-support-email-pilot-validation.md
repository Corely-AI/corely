# #996 Support email pilot validation

- Issue and parent: [#996](https://github.com/Corely-AI/corely/issues/996) under [#986](https://github.com/Corely-AI/corely/issues/986).
- Prerequisites: [#994 founder notifications](https://github.com/Corely-AI/corely/issues/994) and [#995 external agent runbook](https://github.com/Corely-AI/corely/issues/995).
- Branch: `996-support-email-pilot-validation`, initially based on `origin/development` at `d08e056ad47ded752b00a9107b33153579ac2e30`. Before publishing, verify that the comparison base contains the delivered prerequisites and refresh the tests and links.
- PR: pending prerequisite integration or a verified stack base.

The [operator runbook](../devops/support-email-pilot.md) covers the protected root
Zoho Mail baseline, approved receiving subdomain, workspace and pilot delivery,
explicit human review and a rollback drill. The DNS helper captures the root
mail records with operator-supplied existing DKIM selectors and compares two
snapshots independently of record order. It reports changed record labels and
rejects incomplete snapshots. DNS results cover the captured records. Separate
provider routing and delivery observations are required for acceptance.

## Local verification

The [local preflight](../devops/support-email-pilot.md#local-preflight) was exercised
against disposable PostgreSQL 16. The detached verification checkout `3d36f112`
joined #991 `7a21367d`, #990 `dddc9116`, #994 `10ed4268`, #993 `5bb7d608` and
#995 `27b702a9`. The local join preserved
transaction-scoped review reads and bounded email text normalization with the
declared content language. Architecture checks passed. Repeat the preflight on
the final integrated release candidate.

| Check                                              | Observation                                                                                                                                                                                                                                                                                                                                                   |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| DNS helper                                         | Three fixture tests passed for record sets, drift, incomplete snapshots and resolver failures.                                                                                                                                                                                                                                                                |
| PostgreSQL migration and routing                   | All 42 migrations applied to fresh disposable databases. An upgrade from the 40-migration `d08e056ad` baseline applied only the two support migrations and preserved an existing synthetic Helpdesk ticket and internal note. Three routing tests passed for signed setup, scope, rotation and saving or clearing exact CC defaults with revision protection. |
| Helpdesk and review                                | Seventeen PostgreSQL cases passed. Duplicate receipt, attachment retry, quarantine, stale draft, reviewer revocation, provider acknowledgment loss, and follow-up to the approved outbound reference are covered. An actual proposal notice led to an edited approval and a single fake-provider submission.                                                  |
| Scheduled CLI                                      | Three PostgreSQL cases passed through the scheduled grant transport, using a local test keyring. They cover redaction, ineligible scope, stale and repeated requests, and revoked or expired grants.                                                                                                                                                          |
| Reply adapter, normalization, timing and redaction | Twenty-one tests passed with a fake provider or synthetic data, including acknowledgment loss, signed callback reconciliation, bounce and daylight-saving transitions. Ten cases cover the outbound path, including exact recipients in the serialized SDK request.                                                                                           |
| External investigation                             | The [runner drill](../backend/scheduled-support-investigation.md#offline-synthetic-drill) passed with an isolated Docker investigator and a synthetic CLI fixture for the same contract. It covers language, checked source references, revoked access, and replay after a lost response.                                                                     |

The runner drill uses its fixture for the CLI response boundary. The Helpdesk
and scoped CLI suites test the Corely implementations independently. The final
release still requires a controlled journey through the selected provider,
pilot routing, operator review and the authorized source checkout.

In the outbound harness the retained CC list stayed fixed after a workspace
default changed, and the request contained only approved recipients. Both
explicitly empty and omitted CC sent only to the customer even when a workspace
default existed. Copy-only delivery or bounce did not mark the customer reached
or cause a second send. The proposal integration checks that the agent cannot
set recipients, a human's empty CC override persists after regeneration, and
the agent-facing work state keeps that override private. A stale or unauthorized
reviewer cannot approve recipients, and replay with a changed CC list is
rejected. The harness verifies the application and provider request. Pilot
acceptance checks actual mailbox delivery and routing loops.

## Browser evidence

These are synthetic reviewer screenshots from the prerequisite validation.

- [Stalled intake retry, phone](989-assets/phone-stalled-email.jpg) and [quarantine review, phone](989-assets/phone-email-release.jpg). The intake flow uses a signed synthetic webhook and the local worker with fixture provider responses.
- [Saved edit and private evidence, desktop](991-versioned-support-proposals-assets/desktop-proposal.jpg), [exact proposal CC approval, phone](991-versioned-support-proposals-assets/phone-confirmation.jpg) and [stale draft recovery, phone](991-versioned-support-proposals-assets/phone-stale-recovery.jpg). The reviewer browser flow used the real local API after seeding the receipt and proposal. It verified that clearing CC survives regeneration and reload, then approved the displayed recipients and observed a pending reply.
- [Concurrent edit recovery, desktop](991-versioned-support-proposals-assets/desktop-concurrent-edit.jpg) shows why the reviewer must explicitly reload or reapply an unsaved draft before saving over a newer revision.
- [Default CC settings, desktop](990-assets/cc-settings-desktop.png) and [phone](990-assets/cc-settings-phone.png) used the real local workspace settings API. [Approved CC, desktop](990-assets/reply-confirmation-desktop.png), [empty CC, phone](990-assets/reply-confirmation-phone.png) and [uncertain delivery after manual follow-up, phone](990-assets/reply-uncertainty-phone.png) used route fixtures in the browser. The acknowledgment-loss and retry assertions use persisted state with a fake provider.
- [Reviewer schedule, desktop](994-assets/review-notification-settings-desktop.png) and [denied access after reviewer removal, phone](994-assets/review-notification-revoked-phone.png). Chromium passed again during this preflight on #994's verified local stack with its actual API and outbox worker.

Use the [Helpdesk Playwright config](../../apps/e2e/playwright.helpdesk.config.ts)
and the local stack prerequisites in the ticket records for
[#989](989-inbound-support-mail.md), [#990](990-confirmed-support-replies.md),
[#991](991-versioned-support-proposals.md) and [#994](994-support-review-notifications.md). Use only their guarded loopback
fixtures and record the actual UI and provider test boundary.

## Operational acceptance

The approved CC case requires controlled observations of each recipient and a
loop check, plus a local empty-CC test. Record previous workspace defaults
before changing them and verify that they were restored after the drill.
The release owner records authenticated root DNS and Zoho baselines, pilot
mail and scheduler results, controlled external delivery, rollback and sign-off
privately. Keep #996 open until the owner records that operational acceptance.
