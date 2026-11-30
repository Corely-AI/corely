# #574 Daily Work tool lookup

## Tracking and outcome

- [Issue #574](https://github.com/Corely-AI/corely/issues/574), part of [#573](https://github.com/Corely-AI/corely/issues/573).
- Branch `574-daily-work-tool-lookup` targets `development`.
- [PR #596](https://github.com/Corely-AI/corely/pull/596).
- Tasks provides one permission-checked lookup for the browser and remote pilot adapters.

## Reuse and plan

The lookup uses the existing Tasks list and visibility policy. It projects the authorized
results through a strict shared contract with a 10-item cap, source links and retrieval time.
The source link follows the task citation used by operational briefings. The read is independent
of Copilot execution and uses existing task records.

## Verification

Use an isolated `tasks_test_*` PostgreSQL database with the current migrations applied. Set
`TASKS_TEST_DATABASE_URL` and run the Tasks HTTP and Copilot regression suites from
`services/api`:

```sh
pnpm exec vitest run --testTimeout 20000 --hookTimeout 30000 --maxWorkers 1 --minWorkers 1 \
  src/modules/tasks/__tests__/daily-work-tool.int.test.ts \
  src/modules/tasks/__tests__/employee-tasks.int.test.ts \
  src/modules/ai-copilot/__tests__/operational-task-tools.spec.ts
```

The fixture includes a linked staff member's task, ten colleague tasks, another workspace, and
another tenant. It checks visibility, the cap, empty results, source and freshness, runtime access
changes, and exact output fields using synthetic data.

| Check                                                   | Observed result                                                                                      |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Tasks HTTP and Copilot regression suites                | 26 of 26 passed on isolated PostgreSQL 17 in Docker.                                                 |
| Full API with the signed-in synthetic pilot account     | The Docker runtime returned the correct open task and Backoffice citation in each of two workspaces. |
| Affected API build, formatting, and changed-source lint | Passed.                                                                                              |
| Architecture diagnostics                                | Identical to `development` on Windows.                                                               |

The stock Docker build stopped at Testkit's `tsdown` lookup. The Docker runtime smoke used the
branch's compiled API, Config, and Contracts in the existing local Linux API image.

## UI/UX evidence

API-only work. The Backoffice browser control and rendered verification are tracked in
[#576](https://github.com/Corely-AI/corely/issues/576).

## Impact and remaining work

The Backoffice HTTP adapter starts disabled. Remote authorization and transport are tracked in
[#575](https://github.com/Corely-AI/corely/issues/575) and
[#577](https://github.com/Corely-AI/corely/issues/577).
