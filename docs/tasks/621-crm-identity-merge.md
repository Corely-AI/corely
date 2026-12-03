# 621 — Duplicate identity review and merge

## Implementation steps

1. Suggest same-kind identities using normalized email, phone and organization website domains.
   Do not use names alone as matching evidence.
2. Add a separately permissioned preview and confirmed Party-owned merge command. Lock both
   records, revalidate the preview, preserve source data and existing references, and retain roles.
3. Keep the source as an archived, read-only identity pointing to the surviving record. Group
   aliases in CRM related-record queries so existing notes, files and deals remain accessible.
4. Verify tenant isolation, stale previews, unsupported roles, conflicting tax identities, retries,
   rollback and references owned by connected apps.

## Delivery

Branch 621-crm-identity-merge. Temporary base 620-crm-notes-timeline (#643), including #615 and
related-record access from #636. Parent #611; recorded prerequisite #615. The notes base is needed
to verify retained timeline and private-file references. Retarget and recheck after prerequisites integrate.

## Ownership

Party owns merge decisions and storage. Existing source IDs remain valid historical references.
CRM reads identity groups through Party's public query port and does not rewrite other modules'
tables. Contacts and relationships added to the survivor retain their source mapping in provenance.
Personnel/student/guardian roles and conflicting nonempty tax identities block the sales merge.

## Validation

- PostgreSQL suites: five merge cases and three adjacent notes/timeline cases passed, using
  tracked migrations on disposable databases. Verified evidence normalization, protected roles,
  permission and tenant rejection, immutable invoice/booking IDs and snapshots, contact provenance,
  company link deduplication, competing merges, stale previews, rollback and idempotent retries.
  Private file downloads continue after merging and reject foreign tenants and revoked rights.
- The migration also applied successfully to the populated local Docker validation database.
- Docker API/Backoffice Chromium flow passed: reviewed evidence, canceled with Escape, recovered
  from a stale preview, selected fields, confirmed, opened grouped history and followed the
  source's current-identity link. Checked 1440×900 desktop and 390×844 phone layouts. The phone
  dialog stays within the viewport and scrolls to the action buttons.
- The API-hosted outbox recognizes the merge fact and rejects malformed deliveries permanently;
  its unit case passed. No external delivery or workflow side effect is attached to this fact.
- API build and typecheck passed. Targeted lint has no errors. Web Features typecheck retains
  five existing Cash Management/People test errors. Architecture check retains 53 baseline
  findings. Full repository checks are not green.
- Running both database suites in parallel exposed concurrent Prisma generation in the existing
  test harness. The sequential run completed all eight tests; the failed parallel run is not
  counted as a pass.

## UI evidence

- [Desktop review](621-assets/merge-desktop.png)
- [Phone review](621-assets/merge-mobile.png)

## Limits

Keep Draft for prerequisite integration, required CI, broader locale/role browser coverage and
review. English owner flows were inspected; German/Vietnamese strings are supplied. Cross-app
checks verify stored reference/snapshot preservation and Party historical lookup, not every
connected app's full browser journey. Other apps retain their existing filters. Notes remain
separately owned CRM activities; source identity fields and role/restore commands are read-only.
Merges support bounded sales identities, preserve historical records and do not provide an undo
command. The nullable alias migration must remain if application code is rolled back.
