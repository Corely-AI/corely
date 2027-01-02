# Documentation

Corely is a collection of connected, AI-native apps for running a team’s
internal operations. Teams start with the capabilities they need and expand
into finance and specialist operations as their work demands.

Finance is optional; accounting is not a prerequisite for operational apps.
Implementation evidence, target design and unvalidated hypotheses are kept separate.

- [Shared workspace experience](./menu/FREELANCER_COMPANY_MODE.md) — solo and team configuration

- [Deal card signals](./tasks/845-deal-card-signals.md) — customer and owner context, close dates, follow-up status, and verification.
- [Lead reply assist](./tasks/843-lead-reply-assist.md) — authorized reply previews and reviewed follow-up drafts.
- [Lead card conversion](./tasks/842-lead-card-conversion.md) — convert an inquiry from the board with an optional deal.
- [Lead card actions](./tasks/841-lead-card-actions.md) — email, call logging and follow-up scheduling.
- [Lead board follow-up filters](./tasks/840-lead-follow-up-filters.md) — card signals, filter behavior and signed-in Backoffice evidence.
- [CRM communication privacy](./backend/crm-communications-privacy.md) — approved mailbox access, Gmail and Microsoft 365 sign-in, durable send receipts, record outreach, no-reply reminders, provider signals, atomic sync and private meetings.
- [Calendar adapter contract for review](./architecture/crm-calendar-adapters.md) — consent, occurrence identity, cancellation and retry requirements for later adapters.
- [Appointment meeting links](./backend/appointment-meetings.md) — post-booking setup, guest access and Google Meet configuration.
- [MISA meInvoice sandbox integration](./tasks/668-vietnam-einvoice-misa.md) — Vietnamese pilot configuration and reconciliation.

## Public documentation

- [Corely user guides](../docs-site/README.md) serve as the source for the public manual in all ten app languages.
- [Accounting user manual and pilot integration](./tasks/663-vietnamese-accounting-pilot.md)
- [German accounting profile (SKR03)](./tasks/683-german-accounting-profile.md) — EUR ledger setup for German companies and its limits
- [Correcting posted vendor bills on a statutory ledger](./tasks/686-vendor-bill-corrections.md) — payment reversal and void with a reason

## Engineering workflow

- [Corely Engineering Guide](./engineering-guide.md) — ticket delivery, verification, PRs and UI/UX review
- [Agent skills](./ai/skills-management.md) — task-specific workflows customized for this repository
- [Knowledge from reviewed support replies](./backend/knowledge-procedures.md#from-reviewed-customer-support-replies) — scoped reports, private drafts and workspace publication

## Product direction

- [Corely strategy](./products/corely/README.md)
- [Long-term 32-app map](./products/corely/app-catalog.md) — not a delivery or availability commitment
- [Focused launch proposal](./products/corely/launch-plan.md) — Schedule, Team, Daily Work
- [Paid 1:1 coaching in Backoffice](./specs/coaching-backoffice-flow/README.md) — illustrated coach and client flow with [implementation tickets](./specs/coaching-backoffice-flow/implementation-tickets.md)
- [Appointment cover during staff absence](./products/openbuk/booking-availability.md#cover-during-a-staff-absence) — manager review, rescheduling and cancellation
- [Pilot booking decision](./products/corely/pilot-booking-decision.md) — OpenBuk replacement, staff surface and cutover gates
- [Pilot research protocol](./products/corely/pilot-research-protocol.md) — hypotheses, baseline measures and evidence handling
- [Conditional P2 promotion criteria](./products/corely/p2-promotion-criteria.md) — eight epic-specific evidence checklists; no implementation commitment
- [Budgets spend-source discovery](./tasks/361-budget-spend-basis.md) — proposed supplier-bill basis and reconciliation example
- [P1/P2 backlog package](./products/corely/p1-p2-backlog/README.md) — issue specifications and live project reconciliation
- [P1/P2 capability reuse inventory](./products/corely/p1-p2-backlog/capability-reuse-inventory.md) — current owners, evidence and residual gaps for all 68 features
- [Repository alignment and discrepancies](./products/corely/repository-alignment.md)
- [Connected-app architecture and ownership](./architecture/connected-apps.md)
- [Positioning decision](./decisions/ADR-0002-connected-operations-apps.md)
- [Focused App Center, Invoice and HR surfaces](./decisions/ADR-0003-focused-app-surfaces.md) — approved application host plan, callback matrix and retained legacy-traffic gates
- [Focused-surface source, host and backlog inventory](./architecture/focused-app-surfaces-inventory.md) — current reuse evidence, legacy routes and bounded deployment observations
- [Corely-native SSO and app sessions](./decisions/ADR-0004-central-identity-app-sessions.md) — existing Identity selected, application hosts approved; runtime delivery remains pending

Dated implementation/status reports retain historical context; they do not prove
current readiness or authorize implementing the catalog.

## Structure

### 🏗 Architecture

High-level design, boundaries, and core decisions.

- [Upgradeable app customizations](./architecture/upgradeable-apps.md)
- [Source release inventory](./tasks/457-export-app-release-inventory.md)
- [Architecture Overview](./architecture/architect.md)
- [Boundaries](./architecture/BOUNDARIES.md)
- [Overall Structure](./architecture/overall-structure.md)
- [Integrations Capability Layer](./architecture/integrations-capability-layer.md)
- [Ports & Adapters](./architecture/ports-adapters-migration.md)
- [SSE Streaming](./architecture/sse-streaming.md)
- [Offline First](./architecture/offline-first.md)
- [Offline Implementation](./architecture/offline-implementation.md)

### 🤖 AI & Copilot

Design and implementation of the AI features.

- [AI Copilot](./ai/ai-copilot.md)
- [Authorized Tasks assistant verification](./tasks/326-authorized-operational-copilot-tools.md)
- [Cited Knowledge answer verification](./tasks/325-cited-knowledge-answers.md)
- [Morning operations briefing verification](./tasks/329-source-linked-operations-briefing.md)
- [Streaming Architecture](./ai/COPILOT_STREAMING.md)
- [Streaming Implementation](./ai/copilot-streaming.md)
- [Prompt Management](./ai/prompt-management.md)

### ⚙️ Backend

Backend specific documentation.

- [Customers and CRM](./backend/customers-and-crm.md) — People, Companies, duplicate merges, bulk People actions, open lead links, lead board, sales history, conversion, notes, timelines, pipelines, table views, shared identity, permissions, and self-hosted reconciliation
- [CRM deal board filters](./tasks/846-deal-board-filters.md) — shared filters, per-currency totals and browser evidence.
- [CRM CSV imports](./backend/crm-imports.md) — private mapped previews, confirmed background execution, row recovery and retention.
- [CRM CSV exports](./backend/crm-exports.md) — authorized bounded queries, private downloads, retries and retention.
- [CRM export delivery](./tasks/623-crm-csv-export.md) — implementation checks and responsive brand evidence.
- [Typed CRM fields](./backend/crm-custom-fields.md) — current record access, versioned editing and metadata limits.
- [Configurable CRM record design](./architecture/crm-configurable-records.md) — proposed object, relation and layout boundaries for review.
- [CRM segments, email permission and batch email](./backend/crm-segments-batch-email.md) — contact filters, saved segments, suppression list, approved per-recipient sending, unsubscribe and bounce handling.
- [CRM search and favorites](./backend/crm-search-favorites.md) — authorized record queries, current navigation and scoped preferences.
- [CRM search/favorites UI evidence](./tasks/624-crm-search-favorites.md) — responsive themes, locales and keyboard checks.
- [CRM brand alignment review](./tasks/628-crm-ui-brand-review.md) — shared controls, theme borders, responsive layouts and browser evidence.
- [Invoice delivery and receivables](./backend/invoice-receivables.md) — delivery history, payments, credits and reminder policy

- [Incoming supplier invoices](./backend/incoming-invoice-email.md) — upload, workspace forwarding, draft review, and Resend setup
- [Duplicate spend and payment holds](./backend/spend-safety.md)
- [Workspace finance rules](./backend/finance-workspace-rules.md)
- [Payment batches, approval, and Finance handoff](./backend/payment-batches.md)
- [External payment reconciliation](./backend/payment-reconciliation.md)
- [Bank statement and supplier activity import](./backend/finance-statement-import.md)
- [Native Finance statuses and payment evidence](./tasks/956-native-finance-status.md)
- [Vendor bill review and settlement](./backend/vendor-bill-review.md) — review policies, outstanding balances, and external schedule evidence
- [Budget plans](./tasks/362-budget-plans.md), [Purchasing spend projection](./tasks/363-budget-source.md), and [advisory variance](./tasks/364-budget-variance.md)
- [Vendor bill accountant export](./backend/vendor-bill-accountant-export.md) — original files, batch replay, and linked adjustments
- [Supplier invoice requests](./backend/supplier-invoice-requests.md) — purchase order emails, recurring invoice collection, supplier validation, optional originals, payment instructions on vendor bill PDFs, and supplier balance top-ups
- [Customer invoice issuance and corrections](./backend/invoice-lifecycle.md) — tax and currency checks, issuance retries, correction drafts and optional Accounting
- [Vietnamese sales journal pilot](./tasks/669-vietnam-sales-postings.md) — sales, cash and bank receipts, corrections, and verification
- [Invoice accountant handoff](./backend/invoice-accountant-handoff.md) — private PDF and reconciliation package for manual review
- [Project time and monthly invoices](./tasks/572-project-time-invoicing.md) — timer, time corrections, and draft creation
- [Working-time recording decision](./tasks/339-time-recording-decision.md) — Corely Time use case, Clockify import, record authority and visibility
- [Working time](./backend/working-time.md) — Clockify import, explicit staff links, Sync now, reviewed corrections, period review, payroll export (CSV schema v1) and privacy
- [Clockify import and corrections verification](./tasks/340-time-import-corrections.md)
- [Working-time period review and export verification](./tasks/341-time-period-export.md)
- [Appointment invoice drafts](./backend/appointment-invoice-drafts.md) — reviewed billing from OpenBuk appointments
- [Finance inbox](./backend/finance-inbox.md) — a shared queue in Purchasing and Expenses with per-source access and owner record links
- [Finance Inbox acceptance](./tasks/944-finance-inbox-acceptance.md) — the twelve journeys and their browser, PostgreSQL, and CLI verification
- [Finance follow-ups](./backend/finance-follow-ups.md) — overdue owner items and scoped in-app reminders. [Verification and screenshots](./tasks/957-finance-follow-up.md)
- [Finance document routing](./backend/finance-document-routing.md) — payer confirmation, owner draft handoff and restricted originals
- [Finance register](./backend/finance-register.md) — historical and outstanding owner records, currency totals, payment history and accounting exports
- [Expense claims](./backend/expense-claims.md) — employee claims, original receipts, immutable submissions, access and storage
- [Finance documents](./backend/finance-documents.md) — native originals, payment evidence and document revisions
- [Mobile receipt capture verification](./tasks/947-mobile-receipt-capture.md)
- [Employee claim capture verification](./tasks/342-employee-claim-capture.md)
- [Claim review routing verification](./tasks/343-claim-review-routing.md)
- [Claim reimbursement and export verification](./tasks/344-claim-reimbursement-export.md)
- [Receipt reading and duplicate hints verification](./tasks/345-receipt-extraction-duplicates.md)
- [Business expense API access](./backend/expense-api-access.md) — sign-in, permissions, workspace scope and emailed receipt rules
- [Incoming expense receipts](./backend/incoming-expense-receipts.md) — receipt forwarding, CLI upload, assignment, expense submission, and Resend setup
- [Customer support email setup](./backend/support-email-setup.md) — workspace receiving addresses, signed setup tests and pilot rollback.
- [Customer support email intake](./tasks/989-inbound-support-mail.md) — durable receipts, thread matching, message review and recovery.
- [Customer support reply proposals](./tasks/991-versioned-support-proposals.md) — reviewer workflow, private evidence and verified reply approval.
- [Expense lookup and draft approvals](./backend/expense-mcp-drafts.md) — bounded MCP summaries and confirmed draft changes
- [Staff self-service and departure](./backend/staff-self-service.md) — own-field edits, approved onboarding and explicit workspace access follow-up
- [Recurring checklists](./backend/recurring-checklists.md) — one task per assignee/local day, checkbox snapshots and bounded background recurrence
- [Employee tasks](./backend/employee-tasks.md) — Daily Work lifecycle, access, replay/version guarantees and read-only tool lookup
- [Remote Daily Work MCP pilot](./backend/remote-daily-work-mcp.md) — endpoint setup, verification and disablement
- [Backoffice MCP finance drafts](./backend/finance-mcp-drafts.md) — preview, confirmation, invoice scopes and rollback
- [Operational requests](./backend/operational-requests.md) — private drafts, reviewer routing, supporting documents, and cash-bookkeeping handoff
- [Private Knowledge procedures](./backend/knowledge-procedures.md) — owner and review metadata, publication history and authorized file access
- [Published procedure discovery verification](./tasks/324-published-procedure-search.md)
- [Operations Today](platform/operations-today.md) — local-day summaries and source availability.
- [Hiring](./products/corely/hiring.md) — restricted openings and candidates, disabled by default
- [People staff directory](./backend/people.md) — workspace profiles, identity links and private-field access
- [Staff availability and Booking](./backend/people-availability.md) — effective working patterns, dated exceptions and Booking constraints
- [Private absences](./backend/people-absences.md) — revision history, neutral availability and protected personnel files
- [Shifts roster model](./backend/shifts.md) — versioned roster periods, templates, immutable publications, coverage requirements and conflict-checked assignment, change notifications, own schedule, the published-shifts booking policy, and open-shift claims and manager-reviewed swaps through Requests (disabled by default; demand not validated)
- [Assets equipment register, custody and follow-up](./backend/assets.md) — equipment identity, identifiers, condition, location, warranty dates, private documents and change history (disabled by default; demand not validated)
- [Team meetings](./backend/team-meetings.md) — internal meeting records with participants from People and an ordered agenda, suggestions from participants, links to Knowledge procedures and documents by identifier, versioned edits and copying to the next meeting (disabled by default; demand not validated; [decision](./products/corely/meetings.md))
- [Learning training paths and completion records](./backend/learning.md) — ordered steps over published Knowledge procedures and approved links, assignment to staff, attested completion, one follow-up task through Tasks, an overview of outstanding training with export and re-attestation after a procedure is republished, with the [implementation decision](./products/corely/learning.md) (disabled by default; demand not validated)
- [Helpdesk](./backend/helpdesk.md) — internal IT support and a separate [opt-in customer queue](./backend/helpdesk.md#customer-support-queue) in Issues.
- [Asynchronous website support chat](./tasks/997-async-customer-support-chat.md) — published-site intake, anonymous history, private screenshots, and confirmed replies.
- [Authenticated mobile support](./backend/mobile-support.md) — trusted product registration, session lifecycle, offline delivery, and the synthetic device journey.
- [Helpdesk function decision and intake](./tasks/349-helpdesk-support-function-intake.md), [queue and notes](./tasks/350-helpdesk-queue-replies.md), [response target](./tasks/351-helpdesk-response-targets.md), [Knowledge drafts](./tasks/352-helpdesk-knowledge-drafts.md)
- [Initiatives register](./backend/initiatives.md) — larger initiatives with an accountable owner, members, dates, status, change history, milestones over shared Tasks and their progress (disabled by default; demand not validated)
- [Focused app launch catalog](./backend/app-launch-catalog.md) — additive descriptors, scoped product contexts and validated deployment origins
- [Auth and tenant admin sessions](./backend/AUTH.md)
- [Central SSO login and callbacks](./backend/sso.md) — passwordless email codes, password fallback, registered handoffs and isolated verification
- [Background Module](./backend/background.md)
- [Events](./backend/EVENTS.md)
- [Dependency Injection](./di/)
- [Observability](./observability/)
- [Retries](./retries/)

### 🎨 Frontend

Frontend guidelines and specific docs.

- [CRM marketing page](./tasks/656-crm-website-introduction.md) — route, product screenshots, responsive checks and implementation evidence.
- [Coaching marketing page](./tasks/773-coaching-landing.md) — `/coaching` route, homepage menu and hero slider, ten languages and evidence.
- [Coaching programmes, client assistant and translations](./tasks/1042-coaching-programmes-assistant-translations.md) — delivery scope, checks, screenshots and release order.
- [Corely Office service pages](./tasks/723-corely-office-landing.md) — homepage announcement, Vietnamese/German/English pages, contact mode, SEO and evidence.
- [Vietnamese shop owner's handbook](./tasks/750-so-tay-chu-tiem.md) — adviser tools, monthly checklist, CMS feed and review evidence.

- [Brand](./frontend/BRAND.md)
- [Corely landing app](../apps/landing/README.md) — homepage languages, Fieldnotes guides, request-time CMS blog and sitemap, [Vercel releases and routing](../apps/landing/README.md#vercel-releases)
- [Corely.one Search Console](../apps/landing/docs/google-search-console.md) — DNS ownership, sitemap checks and search reporting
- [Menu](./menu/)
- [CRUD and operational entry-point standard](./frontend/crud-ui-standard.md)
- [Skeleton loading for new features](./frontend/crud-ui-standard.md#skeleton-loading-for-new-features)
- [List View Standard](./frontend/list-view-implementation.md)
- [Shared UI Package](./frontend/shared-ui.md)
- [Localization and catalog ownership](./frontend/localization.md)
- [Student and guardian portal](./frontend/student-portal.md) — addresses, sign-in, session scope and redirects
- [App Center](./frontend/app-center.md) — workspace directory on `app.corely.one`, app-specific Backoffice menus and UI evidence
- [Backoffice browser task lookup](./frontend/backoffice-webmcp.md) — opt-in WebMCP pilot, setup and disablement
- [Requests in App Center](./frontend/app-center.md#requests) — signed-in intake, request queue and client updates
- [Focused surface diagnostics](./observability/focused-surfaces.md) — sanitized request observations, release reports and pilot operations gates
- [Focused app UX verification](./frontend/focused-ux-verification.md) — accessibility corrections, locale/keyboard checks and responsive evidence
- [Focused App Shell](./frontend/focused-app-shell.md) — scoped navigation, app switching and client composition
- [Focused Invoice client](./frontend/focused-invoice-client.md) — reused invoice screens, scoped customer/supporting workflows, draft-only assistant and verification evidence
- [Invoice-only launch verification](./tasks/433-invoice-only-navigation.md) — explicit local opt-in, scoped navigation and UI evidence
- [Invoice link migration](./frontend/invoice-link-migration.md) — opt-in legacy handoff, route/query map and rollback
- [Focused HR client](./frontend/focused-hr-client.md) — existing People views through host sessions, scoped navigation and evidence
- [HR privacy verification](./backend/hr-privacy-verification.md) — scoped authorization, private files, revocation and actual test evidence
- [Workspace Session Boundary](./frontend/workspace-session-boundary.md) — validated arrival, per-tab context and draft/write guards

### 🚀 DevOps & Infra

Deployment, configuration, and infrastructure.

- [Docker](./devops/DOCKER.md)
- [Operational recovery rehearsal](./devops/operational-recovery.md)
- [Corely Support email pilot runbook](./devops/support-email-pilot.md) — activation gates, controlled delivery, Zoho regression checks and rollback
- [GitHub Actions backup](../backup/github-actions/README.md)
- [Deploy with Vercel and Supabase](./devops/vercel-supabase.md)
- [Prisma Migration Baseline](./devops/prisma-baseline.md)
- [Configuration](./devops/configuration.md)
- [Corely Sign production configuration](./devops/corely-sign.md)
- [Background Runtime](./devops/background-runtime.md)
- [Self-hosted background jobs](./devops/self-hosted-background.md) — Cloud Tasks setup, local scheduling, and coaching payment recovery
- [Vercel Queues for workflows](./tasks/447-vercel-workflow-queues.md)
- [Customization](./devops/customization.md)
- [Licensing](./devops/licensing.md)
- [Supabase Storage for invoice PDFs](./tasks/448-supabase-pdf-storage.md)

### 🧪 Testing

Testing strategies and E2E guides.

- [Testing Guide](./testing/TESTING.md)
- [E2E Testing](./testing/E2E.md)

### 📦 Features & Modules

Specific feature implementation details.

- [Inventory Notes](./features/INVENTORY_NOTE.md)
- [POS Implementation](./features/POS_IMPLEMENTATION_STATUS.md)
- [POS Offline Runtime](./features/POS_OFFLINE_RUNTIME.md)
- [Workspace Implementation](./features/WORKSPACE_IMPLEMENTATION_SUMMARY.md)
- [Accounting Core Status](./features/ACCOUNTING_CORE_STATUS.md)
- [Accounting Frontend Progress](./features/ACCOUNTING_FRONTEND_PROGRESS.md)
- [Vietnamese period-close review and export](./tasks/671-vietnam-period-close-books.md)
- [CRM Implementation Summary](./features/CRM_IMPLEMENTATION_SUMMARY.md)
- [CRM AI](./features/crm-ai.md)
- [CRM feature audit and delivery plan](./features/crm/crm-implementation-plan.md) — source evidence, data ownership, licensing, and verification
- [Implementation Progress](./features/IMPLEMENTATION_PROGRESS.md)
- [CMS Module](./features/CMS.md)
- [Website Module](./features/website.md)
- [Issues Module](./features/issues.md)
- [Classes Module](./features/CLASSES.md)
- [Students Module](./features/STUDENTS.md)
- [Payment Methods](./features/PAYMENT_METHODS_IMPLEMENTATION.md)
- [Async PDF Download & Long Jobs](./features/invoice-pdf-download.md)
- [Invoice Copilot MVP](./features/invoice-copilot-mvp.md)
- [Tax Snapshot](./features/TAX_SNAPSHOT_IMPLEMENTATION.md)
- [Catalog Module](./features/catalog.md)
- [Custom Attributes Framework](./features/custom-attributes.md)
- [Command Palette](./features/command-palette.md)
- [Coaching Engagements](./features/coaching-engagements.md)

### 📚 Guides

General developer guides and references.

- [Implementation Summary](./guides/IMPLEMENTATION_SUMMARY.md)
- [Module Implementation Guide](./guides/MODULE_IMPLEMENTATION_GUIDE.md)
- [Quick Reference](./guides/QUICK_REFERENCE.md)
- [Module Template](./guides/MODULE-TEMPLATE.md)
- [Debug Stream](./guides/DEBUG_STREAM.md)
- [Environment Setup](./guides/ENV_SETUP.md)
- [Local focused surfaces](./guides/LOCAL_FOCUSED_SURFACES.md) — trusted multi-origin HTTPS, shared API configuration and standalone clients
- [POS Vertical Packs](./guides/POS_VERTICAL_PACKS.md)
- [Vercel Surface Proxy](./guides/VERCEL_SURFACE_PROXY.md)
- [Security Guide](./guides/SECURITY.md)
- [Ghi doanh thu tiền mặt](./guides/GHI_DOANH_THU_TIEN_MAT.md)
- [Nộp tiền mặt vào ngân hàng](./guides/NOP_TIEN_MAT_VAO_NGAN_HANG.md)
- [Bỏ tiền cá nhân vào quầy làm tiền thối (Privateinlage)](./guides/PRIVATEINLAGE_TIEN_THOI.md)
- [Tạo Kassenabrechnung tháng 7 và dịch sang tiếng Đức](./guides/KASSENABRECHNUNG_THANG_7.md)
- [PDF hướng dẫn quản lý tiền mặt trên điện thoại](./guides/huong-dan-quan-ly-tien-mat-mobile.pdf)
- [Import Style](./import-style.md)
- [Legacy Implementation Summary](./guides/ROOT_IMPLEMENTATION_SUMMARY.md)

### 📂 Other Resources

- [Historical plans and status reports](./archive/README.md)

- [Operational access and private-data policy](./platform/operational-access.md) — shared foundation acceptance, current membership, conversation/file access, workspace caches and linked People owner requirements.
- [Opt-in browser session providers](frontend/browser-sessions.md) — shared bootstrap, logout, stale-tab isolation and legacy-origin migration.
- [Focused app navigation and API access](backend/focused-app-navigation.md) — menu contexts and separate operation authorization.
- [Corely CLI](backend/corely-cli.md) — installation, sign-in, workspaces, CRM, receipt and supplier document intake, finance routing, the native finance register and documents, and interactive and scheduled support agent grants.
- [Daily support investigation](backend/scheduled-support-investigation.md) — external runner setup, private recovery, and a synthetic pilot drill.
- [Remote MCP authorization pilot](backend/remote-mcp-authorization.md) — client registration, consent, revocation and configuration.
- [Host-specific sessions and shared API transport](backend/host-sessions.md) — Identity-owned cookie transport and verification limits.
- [Platform Menu API](./platform/menu.md)
- [Resumable pilot setup](./platform/pilot-setup.md) — private OpenBuk checkpoints, explicit publication and manually shared staff invitations
- [Operational package and staff navigation](./platform/operational-package.md) — Booking in the Corely workspace shell, OpenBuk deep links and access gates
- [Tenant Features And Menu Permissions](./platform/tenant-features-and-menu-permissions.md)
- [Best Practices](./best-practices/)
- [Conventions](./conventions/)
- [Decisions](./decisions/)
- [Platform](./platform/)
- [Workflows](./workflows/)
- [Trademarks](./TRADEMARKS.md)

[Backoffice modules, routes and deployment](architecture/architect.md#back-office-deployment)

## Products

- [OpenBuk](products/openbuk/README.md) — studio setup, small-team booking and release gates.
- [Booking availability and write consistency](products/openbuk/booking-availability.md)
- [OpenBuk screenshot walkthrough](products/openbuk/screenshots.md)

- [Frontend consumer checks](frontend/consumer-ci.md) — local checks for focused and existing Vite consumers.

- [Multi-origin session and authorization regressions](testing/multi-origin-regressions.md) — disposable real-session browser journeys and sanitized evidence.
- [Pilot accessibility and locales](tasks/332-pilot-accessibility-locales.md) — keyboard, responsive and locale evidence for the focused package.
- [Native signing ownership](decisions/ADR-0005-native-sign.md)
- [CRM epic review branch](tasks/611-crm-epic-review.md) — consolidated PR heads, merge verification and combined review against development.
- [CRM capability baseline](features/crm/crm-feature-audit.md), [license review](features/crm/crm-license-audit.md), and [source reuse](features/crm/crm-source-reuse.md).
- [Deals board personalization](tasks/849-deal-board-personalization.md)
- [CRM delivery evidence](features/crm/crm-delivery-evidence.md) — ticket outcomes, consolidated PRs, verification and remaining release gates.
- [CRM installation and recovery](backend/crm-recovery.md) — checked-in migrations, backup/restore and callback retry limits.
- [CRM access verification](backend/crm-access-verification.md) — current account/grants, canonical identities, service callbacks and verified recipient routing.
- [Deals board guidance and reviewed tasks](tasks/850-deal-board-guidance.md)
- [CRM operational report and reviewed follow-ups](backend/crm-operational-report.md) — metric definitions, exact approval, opt-in rules and verification limits.
