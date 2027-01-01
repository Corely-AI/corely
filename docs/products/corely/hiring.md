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
