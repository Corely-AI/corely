# 616 — Lead conversion choices

## Implementation steps

1. Reuse the conversion command and company-link correction from #634. Add an explicit
   no-deal option while preserving the previous default and replay fingerprint.
2. Persist the selected company on converted leads, including conversions without a deal.
   Backfill valid existing company links from the converted deal.
3. Extend the wizard with existing Party matches, company selection and an optional deal.
   Keep the resulting Party, company and deal accessible after conversion.
4. Verify retries, concurrent conversion, rollback, permissions and cross-tenant selections.

## Delivery

Temporarily based on 615-crm-people-companies in #638, with the company-link correction from
#634 included. Retarget and recheck after prerequisites integrate.

## Verification

- Fresh Docker PostgreSQL integration suite: 2 passed. Covers selected identities, foreign/kind
  rejection, no-deal rollback and concurrent retries, changed-request conflict and the previous
  five-element replay fingerprint.
- Checked-in migration deployed to disposable Docker PostgreSQL and an upgrade fixture. Verified
  the historical Party/deal IDs survived and the selected company was backfilled.
- API build and API typecheck passed. Web Features typecheck reports five existing failures in
  Cash Management and People tests; no new CRM failures.
- Docker API and Backoffice: Chromium default conversion and contact/company conversion without
  a deal both passed (2 tests). Inspected desktop 1440×900 and phone 390×844 English screenshots.
  Selected contact and company links reopen the resulting records; no deal link is rendered for
  the no-deal path. Error/retry and permission states are implemented; broader role-matrix and
  locale browser runs remain outstanding.

## Public company contract check

The public Deal input includes optional `companyId`, matching the owning command. The command
uses the shared contract directly. A fresh disposable PostgreSQL run passed both conversion
scenarios, including public Deal creation/reload with the selected company and rejection of foreign
or non-company identities. Contracts/Data builds passed after regenerating Prisma for this branch.
This backend contract follow-up does not change the conversion interface.

## UI evidence

- [Desktop conversion](616-assets/conversion-desktop.png)
- [Phone conversion](616-assets/conversion-mobile.png)

Keep Draft pending prerequisite integration, required CI, broader permissions validation and review.
