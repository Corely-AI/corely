# 627 — CRM operational report and reviewed follow-ups

Issue #627, parent #611, dependencies #617/#620. Branch `627-crm-operational-insights`,
temporary base `626-crm-communication-privacy` at b94afa98 (#651).

## Owner assessment and plan

The generic Reporting owner currently provides finance-oriented queries and placeholder metrics.
CRM already owns Deal currency/outcome dates, stage history, Activities, pipeline definitions,
AI/Copilot tools and transactional events. The dashboard calculates from capped list responses;
it is not a complete aggregate source. Add the scoped CRM report query port in that owner,
without cross-module table reads or a configurable dashboard runtime.

1. Define one report: created/won/lost within a half-open UTC date range; current open stock
   independent of that window; closed-deal win rate; overdue deal-linked tasks; current pipeline
   stages and a bounded queue with no activity recorded for ten days. Separate currency totals,
   unknown values and safe-number overflow. Never add unlike currencies or fabricate FX.
2. Aggregate through the existing CRM persistence owner and pipeline/query interfaces. Keep
   private inbox/calendar details, notes and personnel data out of report/AI projections.
3. Reuse existing CRM activity creation for reviewed follow-ups, with current rights, explicit
   approval, signed actor/workspace/run-bound proposals, source freshness and idempotent apply.
   Extend existing Copilot approval continuation handling, not a second assistant.
4. Add one explicitly configured CRM event consumer for won-deal follow-up activities using
   existing activity commands and outbox. It is a fixed domain policy, not a new workflow engine,
   employee Tasks owner, general builder or implicit external-delivery policy. Assess the
   existing general Workflow engine; its runtime tasks remain distinct from CRM activities.
5. Keep report/action/configuration flows useful without AI. Reuse shared Corely UI, locale,
   loading/error/empty/denied/stale/keyboard/phone/desktop/theme standards and rendered evidence.
6. Verify exact aggregates beyond list caps, scope/rights/revocation, source changes, tampered or
   expired proposals, explicit apply, duplicate fact delivery, policy pause and atomic rollback.
   Use synthetic local Docker data and fake AI only. Preserve unpromoted advanced features.

## Implementation and verification

Implemented the CRM report query port/adapter, strict public schemas and endpoints, current
access checks, reviewed follow-up service, opt-in won-event consumer, versioned extension rule,
Copilot tools/approval union and shared assistant renderer. Existing CRM Activity commands,
transactional idempotency, audit and outbox own effects. No migration or external delivery.

The generic Reporting owner is finance-oriented and includes placeholder metrics. The general
Workflow runtime's execution tasks are separate from CRM activities; neither owner was copied
or expanded into a new builder. Metric definitions and concrete limits are documented in
[CRM operational reporting](../backend/crm-operational-report.md).

Actual checks so far:

- Nine PostgreSQL cases across report/review/trigger suites passed together (116.60s):
  more than 100 Deals, UTC boundaries, currency grouping, owner/pipeline/tenant isolation,
  missing rights, source/history changes, concurrent proposals, signed run binding, expiry,
  revoked access before cached replay, duplicate events, pause and atomic audit rollback.
- Twelve backend unit cases passed (7.93s), including existing Tasks SDK approval regression,
  CRM current-AI gates, exact stored approvals, owning command/redacted tool facts, and unsafe
  monetary sum handling. Two assistant renderer cases passed (9.75s).
- Contracts, Prompts and API builds passed. API and Web Shared typechecks passed. Web Features
  reports the same five existing Cash/People test errors; no CRM type error was introduced.
- Architecture check retains the 53 existing findings. Prompt guard retains five existing inline-prompt
  findings outside this change. These aggregate gates are not claimed green.
- Final Chromium journey passed (26.5s), after the completed production build was served in the
  task-owned Docker preview with the rebuilt API. Captured 45 states, including 12 theme/locale/
  viewport combinations plus their scrolled value/rule views. Confirmed Inter, no document
  overflow, reduced motion, phone currency-table keyboard scrolling, dialog focus containment,
  explicit review/apply, stale recovery, rule opt-in/pause, retry, date validation and denied UI.
  Report totals, review/apply and rule commands use the actual API. The old-activity queue and
  denied/error displays are explicit route projections; PostgreSQL tests verify their server rules.

The page uses shared CRUD layout, semantic tokens, shared cards/tables/dialogs/selects/buttons,
Inter, localized EN/DE/VI text and layout-matched skeletons. The browser review found that a
changed-source conflict showed only a generic error; the corrected UI explains recovery and
requires a fresh review before another apply. Rule conflicts offer reload. Date confirmations
show the local display zone and link the exact Deal source. The report date filters remain UTC.

## Selected UI evidence

- [Desktop dark report](./627-assets/report-en-dark-1440.png)
- [German phone filters](./627-assets/report-de-light-390.png)
- [Vietnamese dark phone values](./627-assets/report-values-vi-dark-390.png)
- [German dark rule](./627-assets/report-rule-de-dark-1440.png)
- [Loading](./627-assets/report-loading-light-phone.png) and
  [empty report](./627-assets/report-empty-light-phone.png)
- [Exact review](./627-assets/follow-up-review-light-phone.png),
  [stale recovery](./627-assets/follow-up-stale-light-phone.png) and
  [created task](./627-assets/follow-up-success-light-phone.png)
- [Rule confirmation](./627-assets/rule-confirm-light-phone.png)
- [Error/retry](./627-assets/report-error-dark-phone.png) and
  [denied access](./627-assets/report-denied-dark-phone.png)

Reviewed the rendered desktop, phone, scrolled currency/rule and confirmation captures. The
currency table keeps horizontal overflow inside a focusable region so keyboard and touch users
can reach every column. Screenshots are synthetic; unit checks cover the assistant renderer,
and no claim of live model behavior or a full assistive-technology audit is made.

No live AI provider, mail provider, remote migration, release, merge or deployment was requested.
The rule is paused until an authorized user explicitly confirms it. Keep the dependent PR Draft
until the dependency chain and required aggregate gates are resolved.
