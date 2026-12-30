# #999 Reviewed support knowledge and recurring topics

[#999](https://github.com/Corely-AI/corely/issues/999) belongs to [epic #986](https://github.com/Corely-AI/corely/issues/986).
The owner promoted it after [#991](https://github.com/Corely-AI/corely/issues/991) integrated.
Branch `999-reviewed-support-knowledge` starts at `198dcce56078d6c78028018f0caa8374a35dcb0d`
and targets `development`. The ticket commits were replayed on `4f79e0dec771cde77313f6f98d95cd81cff3e151`
after [#997](https://github.com/Corely-AI/corely/issues/997) and
[#998](https://github.com/Corely-AI/corely/issues/998) integrated.

The [Knowledge guide](../backend/knowledge-procedures.md#from-reviewed-customer-support-replies)
describes the workspace opt-in, current approved replies, bounded topic grouping, private engineering
drafts, and authorized human publication. Publication pins the source identity and revalidates it in
the Knowledge transaction. Revocation or withdrawal prevents publication of the pending draft.
Disabling suggestions leaves support and existing published Knowledge available.

## Verification

- The Helpdesk and Knowledge PostgreSQL suites passed 26 cases on disposable PostgreSQL 16 after
  applying the existing #997 migration. The run includes the website and mobile channel
  isolation, review and delivery checks, plus mobile session revocation and retries from #998.
  The new regression covers duplicate grouping and draft creation, separate reviewer and Knowledge
  permissions, workspace isolation, private content, exact source revision and source withdrawal.
  It verifies that opting out preserves the published article and that replaying a committed
  publication does not send an additional outbox event. Draft and report generation made no provider calls.
- The review follow-up passed 19 focused unit cases. The PostgreSQL rerun verifies grouping across
  reply languages, rejecting known contact details in the author-reviewed content, and saving and
  publishing an article that contains an ordinary calendar date.
- The exact-source API contract build, typecheck, and bundle passed. The Backoffice typecheck and
  production bundle passed. Repository architecture checks passed. This change uses existing
  extension storage and requires no new database migration.
- One Chromium test passed against the built Backoffice and API with the dedicated loopback
  PostgreSQL stack. It verified that an administrator can opt in, designated reviewers can see only
  eligible replies, drafts are private until a human confirms the workspace audience, published
  Knowledge becomes readable, and a withdrawn source blocks a pending draft. The test seeds synthetic
  approved and delivered reply records. The review rerun also simulates a temporary settings outage
  and verifies that the administrator can retry before saving alongside the existing Website chat
  control. It makes no calls to a live mail, model or issue provider.

## Browser evidence

- [Desktop report and private engineering draft, 1440 × 980](999-assets/reviewed-insights-desktop.png)
- [Desktop settings retry, 1440 × 980](999-assets/settings-retry-desktop.png)
- [Phone workspace publication confirmation, 390 × 844](999-assets/workspace-publication-phone.png)
- [Phone withdrawn-source recovery, 390 × 844](999-assets/withdrawn-source-phone.png)

Run the focused browser test against the synthetic local #999 stack. Set the Backoffice and API
origins and use the PostgreSQL credentials configured for your disposable database.
The test rejects other origins and databases before it seeds records.

```powershell
$env:SUPPORT_INSIGHTS_E2E = '1'
$env:HELPDESK_E2E_WEB_ORIGIN = 'http://127.0.0.1:7999'
$env:API_URL = 'http://127.0.0.1:3999'
$env:DATABASE_URL = 'postgresql://postgres@127.0.0.1:6999/helpdesk_test_999'
pnpm --dir apps/e2e exec playwright test --config playwright.helpdesk.config.ts customer-support-insights
```
