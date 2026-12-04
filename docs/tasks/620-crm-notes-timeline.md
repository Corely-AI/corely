# 620 — CRM notes, attachments and timeline

## Implementation steps

1. Keep CRM follow-ups in the existing Activity owner. Employee Tasks remain separate; no automatic Task copies are created.
2. Replace mixed timeline paging with a scoped chronological cursor covering activities and stage transitions.
3. Extend notes with pinning and private document attachments. Resolve current actor and related-record access before mutations and downloads.
4. Verify tied timestamps, mixed-source paging, Party/deal links, retries, rollback, access revocation and the rendered flow.

## Delivery

Branch 620-crm-notes-timeline. Temporary base 615-crm-people-companies (#638), with related-record access from #636 included. Parent #611; dependencies #614 and #615. Retarget and recheck after prerequisites integrate.

## Verification

- Fresh Docker PostgreSQL note/timeline suite: 3 passed. Covers tied timestamps, mixed-source
  paging, Party/deal visibility, keyed creation replay, pinning, private uploads/downloads,
  archival rollback and retries, revoked grants and transactional follow-up completion.
- Related-record access suite: 2 passed during implementation.
- Note-rendering unit suite: 2 passed. Existing rich-text formatting and Markdown remain useful;
  executable elements, attributes and unsafe URLs are excluded.
- Docker API/Backoffice with isolated PostgreSQL and a local GCS emulator: Chromium scenario
  passed. Created a company note, pinned it, uploaded and downloaded verified bytes, reloaded,
  removed its file and unpinned it. Created 52 deal notes concurrently and loaded both timeline
  pages. Inspected English 1440×900 desktop and 390×844 phone captures with no page overflow.
- API build and API typecheck passed. Web Features typecheck retains five existing errors in
  Cash Management/People tests, with no new CRM errors. Architecture check retains 53 baseline
  findings. Full repository checks are not green.

## Corrections verified

The former timeline advanced activities independently of stage history, repeating stage entries
on later pages. The new cursor orders both sources together and accepts scoped legacy IDs.
The concurrent browser fixture also exposed pool starvation after activity creation became
transactional: related-record reads acquired a second connection. Those reads now share the
existing transaction; all 52 creations succeeded.

## UI evidence

- [Desktop notes](620-assets/notes-desktop.png)
- [Phone notes](620-assets/notes-mobile.png)

## Remaining limits

Keep Draft pending prerequisite integration, required CI, broader locale/role browser coverage and
review. Storage validation used an emulator, with a local proxy for its download path; no production
storage or external messages were used. Archived/private orphan objects retain the existing
Documents storage lifecycle. CRM follow-ups remain separate from employee Tasks.
