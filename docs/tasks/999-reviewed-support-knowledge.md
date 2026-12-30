# #999 Reviewed support knowledge and recurring topics

[#999](https://github.com/Corely-AI/corely/issues/999) belongs to [epic #986](https://github.com/Corely-AI/corely/issues/986).
The owner promoted it after [#991](https://github.com/Corely-AI/corely/issues/991) integrated.
Branch `999-reviewed-support-knowledge` starts at `198dcce56078d6c78028018f0caa8374a35dcb0d`
and targets `development`.

The [Knowledge guide](../backend/knowledge-procedures.md#from-reviewed-customer-support-replies)
describes the workspace opt-in, current approved replies, bounded topic grouping, private engineering
drafts, and authorized human publication. Publication pins the source identity and revalidates it in
the Knowledge transaction. Revocation or withdrawal prevents publication of the pending draft.
Disabling suggestions leaves support and existing published Knowledge available.

## Verification

- The Helpdesk and Knowledge PostgreSQL suites passed 24 cases on disposable PostgreSQL 16.
  The new regression covers duplicate grouping and draft creation, separate reviewer and Knowledge
  permissions, workspace isolation, private content, exact source revision and source withdrawal.
  It verifies that opting out preserves the published article and that replaying a committed
  publication does not send an additional outbox event. Draft and report generation made no provider calls.
- The exact-source API contract build, typecheck, and bundle passed. The Backoffice typecheck and
  production bundle passed. Repository architecture checks passed. This change uses existing
  extension storage and requires no new database migration.
- One Chromium test passed against the built Backoffice and API with the dedicated loopback
  PostgreSQL stack. It verified that an administrator can opt in, designated reviewers can see only
  eligible replies, drafts are private until a human confirms the workspace audience, published
  Knowledge becomes readable, and a withdrawn source blocks a pending draft. The test seeds synthetic
  approved and delivered reply records. It makes no calls to a live mail, model or issue provider.

## Browser evidence

- [Desktop report and private engineering draft, 1440 × 980](999-assets/reviewed-insights-desktop.png)
- [Phone workspace publication confirmation, 390 × 844](999-assets/workspace-publication-phone.png)
- [Phone withdrawn-source recovery, 390 × 844](999-assets/withdrawn-source-phone.png)

The focused browser command is `pnpm --dir apps/e2e exec playwright test --config playwright.helpdesk.config.ts customer-support-insights`.
It requires the synthetic local #999 stack on `127.0.0.1` with PostgreSQL at port 6999 and
database `helpdesk_test_999`, API at port 3999, Backoffice at port 7999, and
`SUPPORT_INSIGHTS_E2E=1`. The test rejects all other origins and databases before it seeds records.
