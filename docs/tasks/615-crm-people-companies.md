# 615 — People and Companies

## Implementation steps

1. Reuse Party identity and contact/customer roles for the CRM directory and detail screens.
   Keep the existing CRM account profile routes available.
2. Expose People and Companies with authorized listing, details, editing, archival and restoration.
   Link companies through the existing Party WORKS_FOR relationship.
3. Verify tenant isolation, preserved roles and identity IDs, and desktop/mobile interactions.

## Verification

- API build and typecheck passed. Two PostgreSQL integration scenarios passed for reused customer
  and supplier IDs, account-backed companies, preserved roles, archive/restore, employment links,
  foreign records, transaction rollback and revoked grants.
- Chromium created a company and person, edited the person, linked and unlinked the company,
  archived and restored the identity, and linked the company again in the same page session.
- Reviewed English desktop at 1440 × 900 and mobile at 390 × 844.
- Web Features typecheck reports existing Cash Management and People test errors.

## UI evidence

- [Desktop person and company](./615-assets/person-company-desktop.png)
- [Mobile person and company](./615-assets/person-company-mobile.png)

## Delivery

Based on development. The related-record access work is tracked in PR #636 and sequence work in
PR #632 under prerequisite #614.

## Company retry verification

Seven Backoffice component tests passed. The tests distinguish a recovered company command
from a new choice and keep the original company snapshot if the list refreshes before Save.
Chromium rendered the English People detail component with synthetic data at 1440 × 900 and
390 × 844. After a reload, **Retry previous company change** reused its stored command,
kept the current company visible, and cleared the retry control.
[Desktop](./615-assets/desktop-company-retry.png) · [Mobile](./615-assets/mobile-company-retry.png)
