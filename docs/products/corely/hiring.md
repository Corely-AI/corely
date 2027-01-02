# Corely Hiring implementation decision

On 1 January 2027 the maintainer directed implementation of
[Hiring #1050](https://github.com/Corely-AI/corely/issues/1050) through separate
PRs for its three children. This bounded exception covers only the restricted
[register](https://github.com/Corely-AI/corely/issues/1051),
[interviews and human decisions](https://github.com/Corely-AI/corely/issues/1052),
and [confirmed People handoff and erasure](https://github.com/Corely-AI/corely/issues/1053).
Hiring remains outside the launch package and disabled by default. No pilot or rollout
is approved. Demand, volumes, existing-tool gaps, consent and retention needs and
willingness to adopt remain unverified. Specialist employment and privacy review
is required before a pilot.

Hiring owns workspace-scoped openings and candidates in tenant-scoped extension
storage through @corely/data. Private files use the Documents storage boundary.
Candidates stay separate from Party, CRM, Booking, user accounts and staff. Only
People can create staff after explicit confirmation. No public intake, message
delivery, AI retrieval, candidate ranking, automated decisions, offers or payroll.

## Restricted register

Enable Hiring for the tenant and grant `hiring.manage` to recruiters only.
At `/hiring`, active members with this permission can manage all openings in
the selected workspace. The named hiring manager has read access to that
opening, including its candidate documents. Ownership alone grants no access.
An archived opening is read-only. Closed openings cannot reopen. Only open
positions accept new candidates. Email is required, compared trimmed and
case-insensitive within the opening. Phone numbers also collide after removing
formatting and normalizing an international 00 prefix.

The small register loads the workspace together. Reassess pagination and
write contention before expanding volumes. Commands use an Idempotency-Key,
record versions and a workspace transaction lock. Audit and outbox carry
identifiers and versions without contact data, notes or filenames.

Uploads accept PDF files up to 2 MiB subject to the configured upload cap.
Configure private GCS storage with read, write, list and delete access.
Keep the bucket and prefix stable. Changing either blocks access and deletion
until the original namespace is restored. Only Hiring serves the bytes after
a fresh access check. Each upload first records an opaque staging marker.
Storage writes run outside the workspace transaction. Before referencing the PDF,
Hiring checks permissions, candidate and opening state, version and replay again.
Failed writes and concurrent retries attempt immediate cleanup. A cleanup failure
leaves the marker for recovery.
Keep real candidate data out until retention is operational and reviewed.

## Stage changes, interviews and decisions

Each opening uses Applied, Screening, Interview and Final review in that order.
Recruiters move a candidate forward one step per command. The timeline records
the authenticated actor and server time. Version checks reject stale moves.
Hiring managers can read the timeline on their assigned openings.

An interview stores an instant, a location or meeting link and active workspace
interviewers. Times display in the viewer's time zone. An interviewer without
other access sees only their assigned candidates and meetings. Contact details,
recruiter notes, private documents, decision history and other meetings stay
hidden. Schedule only future interviews. Interviewer access ends when the
application is decided or the opening is closed or archived.

The recruiter explicitly records hired, rejected or withdrawn. The last stage
never selects a candidate automatically. The application cannot be changed after
a decision. This flow has no ranking, recommendations, automated messages or
calendar invitation delivery.

## Confirming a hire

A hiring decision alone creates no staff profile. With People enabled, a
recruiter who also has `people.directory.read` and `people.profile.manage`
can check the prefilled display name and job title, edit them and confirm.
The People create command and the staff ID reference commit together. Contact
details, notes, PDFs and interview history stay in Hiring. No account is created.

## Retention and deletion

Recruiters choose 1–3650 days per workspace. The initial 30 days are an
engineering default. Legal suitability has not been established. Review the
policy with employment and privacy specialists before any pilot.

- A decision starts retention immediately. Closing or archiving a position
  also starts retention for remaining applications without assigning an
  employment outcome. The deadline is the closure instant plus the configured
  number of 24-hour days. Later policy changes apply to future closures.
- A recruiter can confirm erasure earlier, including for a still-open
  application. The candidate record, decision, contact data, notes, interview
  history and document references are removed. Replay records lose their
  original fingerprints. Opaque identifiers, audit records and outbox facts
  remain. People retains its independent staff profile.
- The API outbox delivers `hiring.retention.due` at or after the deadline,
  even if Hiring was later disabled. It locks and rechecks the candidate.
  Erasure commits before file removal. Opaque cleanup keys survive a storage
  outage so retries can finish. Failed uploads have a cleanup check after one
  hour. Monitor delayed or failed outbox deliveries and replay failed jobs
  after correcting storage access. Delivery delays can postpone physical erasure.
  At the deadline the API excludes the application from the register and denies
  document downloads even if erasure is delayed. The browser uses server time
  to remove expired rows from the open register. The outbox schedules its
  wakeup after commit and uses checkpoints for long retention periods.
- This controls live application data. Review database backups, bucket
  versioning and provider retention separately. The account-oriented Privacy
  eraser cannot identify a candidate without an account. Use the candidate's
  explicit erasure action for these requests.

Keep Hiring disabled across intermediate deployments. Records closed on the
register-only or interviews-only branch have no scheduled job. Remove any
synthetic test records from those branches before enabling the full stack.
