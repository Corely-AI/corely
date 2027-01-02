import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { request } from "@corely/api-client";
import {
  classesCommandList,
  classesRoutes,
  parseClassesCommand,
  runClassesCommand,
} from "./classes-commands";

const workspace = "test-workspace";
type Call = { path: string; options: Record<string, unknown> | undefined };

function recorder(result: unknown = { ok: true }) {
  const calls: Call[] = [];
  return {
    calls,
    api: async (path: string, options?: Record<string, unknown>) => {
      calls.push({ path, options });
      return result;
    },
  };
}

function quiet(t: { mock: { method: typeof test.mock.method } }) {
  let stderr = "";
  t.mock.method(process.stderr, "write", (text: string) => {
    stderr += text;
    return true;
  });
  return () => stderr;
}

test("creates a program with its templates from a JSON file and sends a retry key", async (t) => {
  const stderr = quiet(t);
  const folder = await mkdtemp(join(tmpdir(), "corely-classes-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const program = {
    title: "Exam preparation B1",
    levelTag: "B1",
    sessionTemplates: [{ index: 1, title: "Reading: notices and adverts", type: "LECTURE" }],
    milestoneTemplates: [{ index: 1, title: "Mock exam: reading", type: "ASSESSMENT" }],
  };
  const file = join(folder, "program.json");
  await writeFile(file, JSON.stringify(program));

  const data = `@${file}`;
  const command = parseClassesCommand(["classes", "programs", "create"], { workspace, data });
  const { calls, api } = recorder({ program: { id: "p1" } });
  const output = await runClassesCommand(command, { data }, "ws-1", api);

  assert.deepEqual(output, { result: { program: { id: "p1" } } });
  assert.equal(calls[0].path, "classes/programs");
  assert.equal(calls[0].options?.method, "POST");
  // The API reads the key from the header, so the body stays as the tutor wrote it.
  assert.deepEqual(calls[0].options?.body, program);
  const key = calls[0].options?.idempotencyKey as string;
  // Sent once: the API stores the retry result only after the write has finished.
  assert.deepEqual(calls[0].options?.retry, { maxAttempts: 1 });
  assert.match(key, /^[0-9a-f-]{36}$/);
  assert.match(stderr(), new RegExp(`--idempotency-key ${key}`));
});

test("maps reads onto class routes with filters and record identifiers", async () => {
  const { calls, api } = recorder({ items: [] });
  const query = ["classGroupId=group-1", "dateFrom=2027-02-01"];
  const list = parseClassesCommand(["classes", "sessions", "list"], { workspace, query });
  await runClassesCommand(list, { query }, "ws-1", api);
  assert.equal(calls[0].path, "classes/sessions?classGroupId=group-1&dateFrom=2027-02-01");
  assert.equal(calls[0].options, undefined);

  const attendance = parseClassesCommand(["classes", "attendance", "get", "session-1"], {
    workspace,
  });
  await runClassesCommand(attendance, {}, "ws-1", api);
  assert.equal(calls[1].path, "classes/sessions/session-1/attendance");

  const roster = parseClassesCommand(["classes", "milestones", "list", "group-1"], { workspace });
  await runClassesCommand(roster, {}, "ws-1", api);
  assert.equal(calls[2].path, "classes/class-groups/group-1/milestones");
});

test("records a milestone result for one student without retrying it", async () => {
  const data = '{"status":"PASSED","score":72,"feedback":"Letter structure is sound."}';
  const command = parseClassesCommand(
    ["classes", "milestones", "set-completion", "milestone-1", "enrollment-1"],
    { workspace, data }
  );
  const { calls, api } = recorder();
  await runClassesCommand(command, { data }, "ws-1", api);
  assert.equal(calls[0].path, "classes/milestones/milestone-1/completions/enrollment-1");
  assert.equal(calls[0].options?.method, "PUT");
  assert.deepEqual(calls[0].options?.body, JSON.parse(data));
  // The API does not deduplicate this route, so the CLI sends it once and takes no key.
  assert.equal(calls[0].options?.idempotencyKey, undefined);
  assert.deepEqual(calls[0].options?.retry, { maxAttempts: 1 });
  assert.throws(
    () =>
      parseClassesCommand(
        ["classes", "milestones", "set-completion", "milestone-1", "enrollment-1"],
        { workspace, data, "idempotency-key": "k1" }
      ),
    /does not deduplicate/
  );
});

test("records attendance with the caller's retry key in the header", async () => {
  const data = '{"items":[{"enrollmentId":"enrollment-1","status":"PRESENT"}]}';
  const command = parseClassesCommand(["classes", "attendance", "set", "session-1"], {
    workspace,
    data,
    "idempotency-key": "lesson-3",
  });
  const { calls, api } = recorder();
  await runClassesCommand(command, { data, "idempotency-key": "lesson-3" }, "ws-1", api);
  assert.equal(calls[0].path, "classes/sessions/session-1/attendance");
  assert.equal(calls[0].options?.method, "PUT");
  assert.equal(calls[0].options?.idempotencyKey, "lesson-3");
  assert.deepEqual(calls[0].options?.retry, { maxAttempts: 1 });
  assert.deepEqual(calls[0].options?.body, JSON.parse(data));
});

test("sends a keyed write once and asks the user to check before repeating it", async (t) => {
  const fetchMock = t.mock.method(
    globalThis,
    "fetch",
    async () => new Response(null, { status: 502 })
  );
  const options = {
    workspace,
    data: '{"classGroupId":"group-1","startsAt":"2027-02-01T17:00:00.000Z"}',
    "idempotency-key": "series-1",
  };
  const command = parseClassesCommand(["classes", "sessions", "create-recurring"], options);
  await assert.rejects(
    runClassesCommand(command, options, "ws-1", (path, requestOptions) =>
      request({ url: `https://corely.example/${path}`, ...requestOptions })
    ),
    {
      code: "OUTCOME_UNKNOWN",
      message:
        /Check whether it was applied\. If it was not, run it again with --idempotency-key series-1\./,
    }
  );
  // A gateway error does not prove the API stopped, so the same key is not sent again.
  assert.equal(fetchMock.mock.callCount(), 1);
  const [, init] = fetchMock.mock.calls[0].arguments as [
    unknown,
    { headers: Record<string, string> },
  ];
  assert.equal(init.headers["X-Idempotency-Key"], "series-1");
});

test("requires --yes to delete and sends no body", async () => {
  for (const [resource, id] of [
    ["programs", "program-1"],
    ["milestones", "milestone-1"],
    ["resources", "resource-1"],
  ]) {
    const args = ["classes", resource, "delete", id];
    assert.throws(() => parseClassesCommand(args, { workspace }), /requires confirmation/);
    const command = parseClassesCommand(args, { workspace, yes: true });
    // An empty 204 response reaches the command as no value.
    const { calls, api } = recorder(null);
    const output = await runClassesCommand(command, { yes: true }, "ws-1", api);
    assert.deepEqual(output, { result: null });
    assert.equal(calls[0].path, `classes/${resource}/${id}`);
    assert.equal(calls[0].options?.method, "DELETE");
    assert.equal("body" in (calls[0].options ?? {}), false);
  }
});

test("creates sessions from a schedule with an empty body when no data is given", async () => {
  const command = parseClassesCommand(["classes", "groups", "generate-sessions", "group-1"], {
    workspace,
  });
  const { calls, api } = recorder({ items: [] });
  await runClassesCommand(command, {}, "ws-1", api);
  assert.equal(calls[0].path, "classes/class-groups/group-1/sessions/generate");
  assert.deepEqual(calls[0].options?.body, {});
});

test("adds, finds and updates students on the student routes of the customer API", async (t) => {
  quiet(t);
  const { calls, api } = recorder({ id: "student-1" });
  const data = '{"displayName":"Mai Tran","email":"mai@example.test"}';
  const create = parseClassesCommand(["classes", "students", "create"], { workspace, data });
  await runClassesCommand(create, { data }, "ws-1", api);
  assert.equal(calls[0].path, "customers/students");
  assert.equal(calls[0].options?.method, "POST");
  assert.deepEqual(calls[0].options?.body, JSON.parse(data));
  // The API deduplicates on the header, so a retry does not add a second student.
  assert.match(String(calls[0].options?.idempotencyKey), /^[0-9a-f-]{36}$/);

  const query = ["q=mai"];
  const list = parseClassesCommand(["classes", "students", "list"], { workspace, query });
  await runClassesCommand(list, { query }, "ws-1", api);
  assert.equal(calls[1].path, "customers/students?q=mai");

  const get = parseClassesCommand(["classes", "students", "get", "student-1"], { workspace });
  await runClassesCommand(get, {}, "ws-1", api);
  assert.equal(calls[2].path, "customers/students/student-1");

  const patch = '{"phone":"+49 30 000000"}';
  const update = parseClassesCommand(["classes", "students", "update", "student-1"], {
    workspace,
    data: patch,
  });
  await runClassesCommand(update, { data: patch }, "ws-1", api);
  assert.equal(calls[3].path, "customers/students/student-1");
  assert.equal(calls[3].options?.method, "PATCH");
  assert.equal(calls[3].options?.idempotencyKey, undefined);

  // No other customer action is offered.
  for (const action of ["delete", "archive", "guardians", "search"]) {
    assert.throws(
      () => parseClassesCommand(["classes", "students", action, "student-1"], { workspace }),
      /Unknown Classes command/
    );
  }
  assert.throws(
    () => parseClassesCommand(["classes", "students", "get", "../search"], { workspace }),
    /record identifier/
  );
});

test("rejects billing, applications, unsafe identifiers and a missing workspace", () => {
  for (const args of [
    ["classes", "billing", "preview"],
    ["classes", "settings", "get"],
    ["classes", "enrollments", "approve", "enrollment-1"],
    ["classes", "enrollments", "billing-plan", "enrollment-1"],
    ["classes", "groups", "apply", "group-1"],
    ["classes", "constructor", "list"],
    ["classes"],
  ]) {
    assert.throws(
      () => parseClassesCommand(args, { workspace }),
      /Unknown Classes command\. Run corely classes --help\./
    );
  }
  assert.throws(
    () => parseClassesCommand(["classes", "sessions", "get", "../billing"], { workspace }),
    /record identifier/
  );
  assert.throws(
    () => parseClassesCommand(["classes", "sessions", "get"], { workspace }),
    /corely classes sessions get takes <sessionId>/
  );
  assert.throws(() => parseClassesCommand(["classes", "programs", "list"], {}), /--workspace/);
  assert.throws(
    () => parseClassesCommand(["classes", "programs", "create"], { workspace }),
    /classes programs create needs --data/
  );
});

test("lists every action in help and keeps every path on a teaching route", () => {
  const help = classesCommandList();
  for (const [resource, actions] of Object.entries(classesRoutes)) {
    for (const [action, route] of Object.entries(actions)) {
      assert.ok(help.includes(`corely classes ${resource} ${action}`), `${resource} ${action}`);
      // Students are the only routes outside the classes API, and only its student routes.
      assert.equal(route.base, resource === "students" ? "customers" : undefined);
      assert.match(
        route.path,
        resource === "students"
          ? /^students(\/:studentId)?$/
          : /^(programs|class-groups|sessions|enrollments|milestones|resources)(\/|$)/
      );
      assert.doesNotMatch(route.path, /billing|invoice|settings|applications|approve|\.\./);
      // Only writes the API deduplicates take a key, and the CLI never repeats one itself.
      if (route.idempotency) {
        assert.equal(route.idempotency, "header");
        assert.equal(route.manualRetry, true);
        assert.notEqual(route.method, "GET");
      }
    }
  }
});
