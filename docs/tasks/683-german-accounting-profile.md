# 683 German accounting profile (SKR03)

## Tracking and outcome

[Issue #683](https://github.com/Corely-AI/corely/issues/683) enables Accounting for German companies. The work is on `683-german-accounting-profile`, built on the Vietnamese pilot branch `663-vietnamese-accounting-pilot` ([#663](https://github.com/Corely-AI/corely/issues/663)). It reuses that branch's reporting profile, legal-entity binding, journal controls and opening-balance flow.

A German company keeping double-entry books (GmbH, UG, e.K.) can bind a fresh ledger to its verified legal entity. The ledger uses EUR, a calendar fiscal year, mandatory period locking and a service-company subset of the DATEV SKR03 chart.

## Current implementation

- **Contracts.** `AccountingReportingProfileSchema` is a union discriminated by `jurisdiction` (`VN` | `DE`). Stored Vietnamese profiles parse unchanged. `SetupAccountingInput.germanProfile` cannot be combined with `vietnamesePilot`. Opening-balance previews report `VND` or `EUR`.
- **Setup.** `SetupAccountingUseCase` requires EUR, `01-01` and period locking for a German profile. It seeds `GERMAN_SKR03_SERVICE_CHART` and twelve monthly periods with German names (`Januar 2026` …), then writes `accounting.german-profile.activated` in the same transaction. Replaying the same setup is idempotent; a different jurisdiction, entity or fiscal year returns a conflict.
- **Access.** `AccountingAccessGuard` accepts German setup only for a `COMPANY` legal entity in `DE` using `EUR`, resolved from the authorized workspace. The request body never chooses the entity.
- **Controls.** The existing profile-wide controls apply unchanged: legal-entity isolation, draft revisions, correction by reversal and confirmed reopen. Opening balances accept EUR amounts with up to two decimals and `Soll`/`Haben` labels, and post an _Eröffnungsbilanz_ migration journal.
- **Later fiscal years.** The first posting dated in a later calendar year (up to next year) opens that year's twelve periods inside the ledger transaction and writes `accounting.fiscal-year.opened`. Dates before the confirmed first fiscal year stay rejected.
- **Purchasing.** Standard vendor-bill posting and bill payments on a German ledger carry the verified workspace legal entity; a workspace of another entity is refused. The journal, the bill or payment, the audit entry and the replay result commit in one transaction, so a posting refused in a closed month leaves no draft behind and a failed payment cannot be posted twice on retry. A posted, unpaid bill is corrected by voiding it with a reason (`POST /purchasing/vendor-bills/:id/void` with `reason` and optional `reversalDate`), which reverses its journal. Paid bills are corrected by reversing their payments first ([#686](686-vendor-bill-corrections.md)).
- **Vietnamese-only flows.** VND sales posting, supplier VAT posting, the TT133 close report, Vietnamese VAT profiles and the e-invoice cards now check `jurisdiction === "VN"`. They neither run nor appear for German ledgers.
- **SKR03 system accounts.** Cash 1000, Bank 1200, AR 1400, InputVat 1576, AP 1600, OutputVat 1776, OwnersEquity 0800, RetainedEarnings 0860, Revenue 8400, OperatingExpense 4900, COGS 3200, Inventory 3980. The 7 % VAT accounts, common expense accounts and 9000 are included without system keys.

## Not included

These are hypotheses for follow-up tickets, not commitments:

- Automatic invoice and vendor-bill postings with German VAT (19 % / 7 %, reverse charge, Kleinunternehmer).
- DATEV export, SKR04, E-Bilanz and UStVA reconciliation from the ledger. Tax Center prepares VAT returns but does not file them from this profile: users file separately (ELSTER or their tax adviser) and record the submission in Tax Center.
- Non-calendar fiscal years and EÜR for freelancers.
- GoBD certification or a tax adviser's sign-off. None is claimed.

## Verification

- Unit tests cover the contract union and setup exclusivity, the SKR03 chart, the guard's entity checks, the German supplier scope and the EUR opening-row parser.
- PostgreSQL 16 integration tests ran in a disposable Docker database. They cover concurrent German setup, validation and scope rejection, rebind conflicts, mandatory locking and an EUR opening-balance approval. The existing Vietnamese setup, journal, period-report, sales, supplier and VAT-profile suites still pass in the same environment.
- A focused Playwright run used synthetic API responses for a German GmbH workspace in English and German (1440 px) and Vietnamese (390 px). It covered setup confirmation, the request payload, the opening-balance review and the dashboard.

## Rollout and recovery

- Deploy a release that includes the DE/VN reporting-profile reader to every API replica and background runtime before allowing the first German setup. Builds before #684 parse stored profiles as VN only. Keep setup traffic paused during a mixed-version rollout if any old instance can still read Accounting settings.
- Once a German ledger is activated, recover by rolling forward or reverting to a known-good release that includes #684 and retains its schema. Keep the profile, legal-entity binding, chart, periods, journals and audit trail intact. If no compatible release is available, pause Accounting operations while restoring a compatible build. Do not remove or reclassify the stored profile to make an older binary read it.

## UI review

[Setup (de)](683-assets/german-setup-de.png) · [Setup (en)](683-assets/german-setup-en.png) · [Setup (vi, phone)](683-assets/german-setup-vi.png) · [Opening review (de)](683-assets/german-opening-de.png) · [Opening review (vi, phone)](683-assets/german-opening-vi.png) · [Dashboard (en)](683-assets/german-dashboard-en.png)

At 390 px, the opening-balance review table scrolls horizontally inside its card. The Vietnamese pilot screen has the same behaviour.
