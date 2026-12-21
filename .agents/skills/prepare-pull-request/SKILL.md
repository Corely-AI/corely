---
name: prepare-pull-request
description: Prepare a Corely ticket-specific draft PR with concise outcome, reproducible checks and UI/UX review evidence where applicable. Use for PR creation, updates or reviewer handoff.
---

# Prepare a ticket PR

Read [AGENTS](../../../AGENTS.md), [contribution/DCO rules](../../../CONTRIBUTING.md), the actual
issue, full diff, validation evidence and [PR template](../../../.github/pull_request_template.md).

1. Verify the ticket's branch, actual head and intended base, parent/dependencies and existing PR.
   Discover the remote/default branch; do not hard-code `main`. For dependent work, confirm the
   selected base contains the needed contracts and the diff excludes unrelated prerequisite work.
   Recheck the diff and checks after retargeting or implementation changes.
2. Each implemented ticket gets its own PR and issue reference. Reuse its existing PR rather than
   opening duplicates. A tracking epic does not require a second empty PR; an integration PR needs
   an explicit integration outcome. Use a closing keyword only when that PR actually completes
   the issue on the intended integration path; otherwise use `Related to`.
3. Before opening a new PR, run the applicable checks using [local Docker](../../../docs/devops/DOCKER.md).
   Run the affected application and any required services and test databases locally in Docker.
   For prose-only PRs, limit validation to formatting and links. Use current package scripts and
   record actual commands, results, skips and material baseline failures. For environment or
   dependency changes, inspect typed config, examples, bindings, license constraints and consumers.

   Use checked-in Prisma migrations for every schema change. Create and test migrations against
   local Docker PostgreSQL. Never use `prisma db push`, change a database schema directly, or run
   migrations against remote Supabase during PR work. Follow [release](../release/SKILL.md) for
   remote migrations.

4. For interface changes follow [ui-change](../ui-change/SKILL.md). Include screenshots/recording,
   affected routes, relevant responsive/device/locale states and interaction checks, with evidence
   accessible to the reviewer. Backend-only or prose-only work uses a brief UI/UX N/A explanation.
5. Commit with `git commit -s` when delivering the requested ticket, honoring explicit local-only or
   no-commit limits. Push only its branch and create a Draft PR using the verified base. Use a
   structured body argument or a temporary file with `gh pr create --body-file`; do not interpolate
   Markdown into shell code. A request just to draft text does not authorize publication.
6. Write for a reviewer who did not read the chat: issue/outcome, scope/base/dependencies, concise
   change, reproducible verification, UI/UX evidence and material risks. Follow the repository
   template. Do not dump investigation logs, raw payloads or unsupported readiness claims.
7. Read back the PR URL, head/base, body and checks. Keep it Draft until the implementation meets
   the ticket's acceptance criteria, the full diff has been reviewed, applicable local checks and
   required checks available on the draft have passed, and applicable UI/UX evidence is attached.
   Then mark it **Ready for review** (`gh pr ready <number>`) and verify that GitHub shows it as
   ready. End the implementation handoff there so CodeRabbit can review it. Maintainers merge
   after human review and required checks pass. When following up on review status, use the
   [CodeRabbit quota fallback](#coderabbit-quota-fallback). Track only verified progress.

Return PR link, test outcome, UI/UX evidence/N/A, current review state and remaining limits.

## CodeRabbit quota fallback

Use this procedure when checking existing PR reviews during a handoff or a follow-up. CodeRabbit
is primary. Continue only for an open, ready-for-review PR that is eligible under the repository's
review settings. Honor intentional exclusions.

1. Read the PR's current head SHA and the latest CodeRabbit check title, summary and review status
   for that SHA. Verify the check belongs to the CodeRabbit app. Use its findings if it completed
   the review. If it's running, wait for the next check. Report unexplained missing, failed or
   cancelled reviews separately.
2. Consider Cubic only when CodeRabbit explicitly reports `Review rate limited` or exhausted
   review quota for that head. This applies even when GitHub treats the check as passing. Confirm
   Cubic has access and the repository is configured for manual requests.
3. Use one review session per PR to send requests. Immediately before posting, re-read the PR
   head, draft state, CodeRabbit check and Cubic activity. If the head or eligibility changed,
   re-evaluate. Skip a head already requested, queued, running or reviewed. Check the existing
   review log and the PR's comments, checks and reviews. Verify Cubic results come from the Cubic
   app. If an earlier request may apply to this head and you can't verify its scope, flag it for
   human review.
4. With authorization to comment, post one top-level PR comment using
   `@cubic-dev-ai review this PR`. Use `@cubic-dev-ai incremental review` if Cubic has a completed
   review on this PR and its reviewed commit is a verified ancestor of the current head. Add a
   hidden marker on a separate line using `<!-- cubic-fallback-head: FULL_HEAD_SHA -->` with the
   verified SHA. The PR comment and its permalink make the request discoverable across sessions.
   Record the PR, SHA and permalink in the existing review log if one is in use. If posting times
   out, check for the marker before considering another attempt.
5. Verify the actual Cubic result for that head on follow-up. If Cubic hits a limit or cannot
   establish the incremental range, flag the gap for human review and stop retrying. Summarize
   actionable findings once with file and line references where available. Preserve required
   checks and human approvals. Never auto-approve, auto-merge or bypass a required check.

[CodeRabbit check states](https://docs.coderabbit.ai/pr-reviews/status-check) ·
[Cubic review commands](https://docs.cubic.dev/ai-review/interactive-comments)
