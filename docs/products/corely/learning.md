# Corely Learning implementation decision

On 1 January 2027 the maintainer directed implementation of
[Learning #1054](https://github.com/Corely-AI/corely/issues/1054) through one
PR for each of its three children. This bounded exception covers only
[training paths](https://github.com/Corely-AI/corely/issues/1055),
[assignment and attested completion](https://github.com/Corely-AI/corely/issues/1056)
and [outstanding training and re-attestation](https://github.com/Corely-AI/corely/issues/1057),
as bounded in those issues. It follows the earlier exceptions for
[Shifts and Assets](p2-promotion-criteria.md) and
[Hiring](https://github.com/Corely-AI/corely/issues/1050).

The exception does not validate demand. Learning stays outside the launch
package and ships disabled by default (`defaultEnabled: false`). No pilot or
rollout is approved. Repeated onboarding or training gaps, the evidence a team
must keep, and whether a team will maintain training content remain
**unverified**. A record of completion is the only output. Learning holds no
test results, scores, grades or competence ratings, and nothing in it decides
anything about a person.

## What is built

| Ticket | State       | Outcome                                                                                   |
| ------ | ----------- | ----------------------------------------------------------------------------------------- |
| #1055  | Implemented | Training paths: ordered steps that point at published procedures and approved web links   |
| #1056  | Implemented | Assign a path to staff, record attested completion, optional reviewer, one follow-up task |
| #1057  | Implemented | Overview of outstanding training, re-attestation after a procedure changes, CSV export    |

See the [Learning module](../../backend/learning.md) for routes, permissions,
storage and rules.

## Ownership

Learning owns training paths in tenant- and workspace-scoped extension storage
through `@corely/data`. It adds no table and no migration. Knowledge stays the
owner of procedures. A path stores a procedure's id only, and reads its title
and published version through Knowledge's public interface with the reader's
own access. People stays the owner of staff profiles and reporting lines, and
Tasks stays the owner of follow-up tasks. A completion record stores ids, the
acting account, the time and the procedure version. Classes and attendance
remain educational-vertical code and are not reused or relabelled as staff
training.
