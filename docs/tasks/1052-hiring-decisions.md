# 1052 Record recruiter decisions and scope interviews to assigned candidates

## Tracking and outcome

[Issue #1052](https://github.com/Corely-AI/corely/issues/1052) in [Hiring #1050](https://github.com/Corely-AI/corely/issues/1050) · [PR #1067](https://github.com/Corely-AI/corely/pull/1067)

Branch `1052-hiring-decisions` targets `1051-hiring-register`. Depends on #1051.

Openings use a fixed sequence of stages. Recruiters schedule interviews and record a human decision. Interviewers see only their own assignments. There is no message sender, AI retrieval or scoring.

## Reuse and plan

Extend the restricted register and the existing transaction lock. Opening assignments govern manager access. A separate interviewer projection includes the assigned meetings, candidate name and current stage. Server-side identity supplies actor details. No Booking reservations, AI proposals, rankings, outbound notifications or invitations.

## Verification

Move a candidate one stage, schedule an interview and verify the interviewer's limited view. Race two moves at the same version. Only one should apply. Confirm a decision and check the recorded actor.

On Docker PostgreSQL `node node_modules/vitest/vitest.mjs run --workspace ./vitest.workspace.int.ts services/api/src/modules/hiring` passed 8 cases. `pnpm --dir packages/web-features exec vitest run src/modules/hiring` passed 9. Docker API health returned 200 and anonymous register, document and command requests returned 401. `pnpm --dir apps/e2e exec playwright test --config playwright.hiring.config.ts` against Docker Backoffice with HIRING_WEB_PORT set passed all 7 Chromium cases. A stale-action assertion originally raced the refresh. The updated test holds that response until it observes the conflict.

## UI/UX evidence

At `/hiring/:openingId` the English desktop recruiter view (1280×900) recorded logistics, recovered from a stale move and confirmed an outcome. The 390×844 interviewer view showed only the assigned meeting and no recruiter controls. The interviewer validation hint clears after correcting the selection. Screens use synthetic route fixtures.

[progress](./1052-hiring/progress.png)
[schedule](./1052-hiring/schedule.png)
[confirm](./1052-hiring/confirm.png)
[decision](./1052-hiring/decision.png)
[phone-interviewer](./1052-hiring/phone-interviewer.png)
[stale](./1052-hiring/stale.png)

## Impact and remaining work

Decisions are final. No emails or calendar invites are sent.

No new tables. No deployment, pilot or customer validation.
