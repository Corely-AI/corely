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
