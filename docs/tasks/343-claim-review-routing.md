# 343 Route claims for review and resolve policy exceptions

## Tracking and outcome

- Issue and parent/dependencies: [#343](https://github.com/Corely-AI/corely/issues/343) (EXP-02),
  epic [#292](https://github.com/Corely-AI/corely/issues/292). Builds on #342.
- Branch and intended PR base: `343-claim-review-routing` → `342-employee-claim-capture`.
- Goal: the right person decides on each claim, with visible reasons, and approval is never confused
  with payment.
- Scope exclusions: reimbursement evidence and export (#344), extraction (#345), multi-step
  approvals, reminders, notifications.
- Promotion: REL-04 (#334) is still open. This is the bounded direction recorded in the
  [promotion criteria](../products/corely/p2-promotion-criteria.md#ep-expenses--292), not pilot
  evidence.

## Reuse and plan

Canonical description: [Expense claims, Review](../backend/expense-claims.md#review).

| Existing part                        | Decision                                                                                                                                    |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `ApprovalPolicyService`              | Stores every reviewer route as an approval policy, in the same way as Operational Requests                                                  |
| Rule matching in the approval gate   | Moved unchanged to `approval-rules.ts` and shared, so amount rules have one implementation                                                  |
| Reserved policy prefix               | Extended to claims in Approvals and Workflow; their generic APIs neither show nor change these routes                                       |
| Approval gate and workflow instances | Not used. The gate approves automatically when no policy matches, which is unsafe for a claim, and it has no return-for-correction decision |
| Workspace member list                | Reused for choosing reviewers                                                                                                               |

## Verification

Checked on 12 December 2026 with Node 24 and the disposable PostgreSQL 17 container.

| Command or manual check                                                                                   | Result and limits                                                                                                                                                                                                                                                               |
| --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `vitest run src/modules/expenses/__tests__/claims` with `EXPENSE_CLAIM_TEST_DATABASE_URL`                 | Passed. The 10 new tests cover amount and currency thresholds, self-approval, missing or ineligible reviewers, return and resubmission, exceptions, concurrent and replayed decisions, stale decisions, rollback, settings access and that no `Expense` or workflow is created. |
| `vitest run src/modules/requests` with `OPERATIONAL_REQUEST_TEST_DATABASE_URL`                            | Passed. Operational Requests share the changed approval service.                                                                                                                                                                                                                |
| `tsc --noEmit` for `services/api` and `apps/web`; ESLint and Prettier on changed files; `pnpm arch:check` | Passed.                                                                                                                                                                                                                                                                         |
| `playwright test --config playwright.expense-claims.config.ts`                                            | 8 journeys passed against a production web build and a synthetic API, with automated WCAG 2.1 A/AA and overflow checks.                                                                                                                                                         |

The browser journeys do not call the real API.

## UI/UX evidence

Built Backoffice in Chromium with synthetic data. Desktop 1280 × 720, mobile 390 × 844.

- Employee: [reason above the limit](343-assets/claim-over-limit-desktop.png),
  [returned with a note](343-assets/claim-returned-desktop.png),
  [reviewer no longer available, mobile](343-assets/claim-reviewer-unavailable-mobile.png)
- Reviewer: [decision](343-assets/claim-decision-desktop.png),
  [refused until the exceptions are accepted](343-assets/claim-decision-refused-desktop.png),
  [decision, German, mobile](343-assets/claim-decision-de-mobile.png),
  [approved, with history](343-assets/claim-approved-desktop.png)
- Administrator: [settings](343-assets/claim-settings-desktop.png),
  [settings, Vietnamese, mobile](343-assets/claim-settings-vi-mobile.png)

The review found that messages could appear outside the visible area on long pages. They now scroll
into view. German and Vietnamese texts have not been reviewed by a native speaker.

## Impact and remaining work

- No migration and no environment variable. Claims cannot be submitted until an administrator has
  chosen a default reviewer.
- `expenses.claims.settings` is a new sensitive permission; existing tenants need it granted.
- Open: notifications for reviewers and employees, multi-step approval if customers need it, pilot
  evidence.
