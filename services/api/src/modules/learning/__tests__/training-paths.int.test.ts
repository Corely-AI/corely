import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { PrismaService } from "@corely/data";
import { LEARNING_LIMITS, TrainingPathSchema } from "@corely/contracts";
import {
  learningFixture,
  learningTestDatabase,
  type LearningFixture,
  type PathBody,
} from "./learning-fixture";

const url = learningTestDatabase();

describe.skipIf(!url)("Training paths against disposable PostgreSQL", { timeout: 60000 }, () => {
  let prisma: PrismaService;
  let f: LearningFixture;
  const link = (title = "Staff handbook", address = "https://example.invalid/handbook") => ({
    kind: "link",
    title,
    url: address,
  });
  const procedure = (procedureId: string) => ({ kind: "procedure", procedureId });
  const create = async (body: object = {}, options: object = {}) => {
    const response = await f.send("post", "/paths", {
      body: { name: "Opening shift", steps: [link()], ...body },
      ...options,
    });
    expect(response.status).toBe(201);
    return response.body as PathBody;
  };
  /** The update body for a path as it was read: its own fields with step references. */
  const fields = (path: PathBody, overrides: object = {}) => ({
    version: path.version,
    name: path.name,
    description: path.description,
    ownerUserId: path.ownerUserId,
    steps: path.steps.map((step) =>
      step.kind === "procedure"
        ? { id: step.id, kind: step.kind, procedureId: step.procedureId }
        : { id: step.id, kind: step.kind, title: step.title, url: step.url }
    ),
    ...overrides,
  });
  const publish = async (path: PathBody) => {
    const response = await f.send("post", `/paths/${path.id}/publish`, {
      body: { version: path.version },
    });
    expect(response.status).toBe(201);
    return response.body as PathBody;
  };
  const auditActions = async (entityId: string) =>
    (
      await prisma.auditLog.findMany({
        where: { tenantId: f.tenantA, entityId },
        orderBy: { createdAt: "asc" },
      })
    ).map((row) => row.action);

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    prisma = new PrismaService();
    await prisma.$connect();
    f = await learningFixture(prisma);
  });
  afterAll(async () => {
    await f?.cleanup();
    await prisma?.$disconnect();
  });

  it("lets a training owner create, edit, publish and archive a path", async () => {
    const opening = await f.publishedProcedure("Opening checklist");
    const created = await create({
      description: "First week on the floor",
      steps: [procedure(opening), link()],
    });
    expect(created).toMatchObject({
      version: 1,
      status: "draft",
      ownerUserId: f.users.owner,
      ownerName: "owner",
      access: { canManage: true },
    });
    expect(created.steps).toEqual([
      {
        id: expect.any(String),
        kind: "procedure",
        procedureId: opening,
        available: true,
        title: "Opening checklist",
        procedureVersion: 1,
      },
      { id: expect.any(String), ...link() },
    ]);

    // A draft is not approved yet: readers neither list nor open it.
    expect((await f.send("get", "/paths", { actor: "reader" })).body).toMatchObject({
      items: [],
      total: 0,
      access: { canManage: false },
    });
    expect((await f.send("get", `/paths/${created.id}`, { actor: "reader" })).status).toBe(404);

    const closing = await f.publishedProcedure("Closing checklist");
    const [first, second] = created.steps;
    const edited = await f.send("patch", `/paths/${created.id}`, {
      body: fields(created, {
        name: "Opening and closing",
        steps: [
          { id: second.id, ...link("Team handbook") },
          { id: first.id, ...procedure(opening) },
          procedure(closing),
        ],
      }),
    });
    expect(edited.status).toBe(200);
    expect(edited.body).toMatchObject({ version: 2, name: "Opening and closing", status: "draft" });
    expect((edited.body as PathBody).steps.map((step) => step.title)).toEqual([
      "Team handbook",
      "Opening checklist",
      "Closing checklist",
    ]);
    expect((edited.body as PathBody).steps.slice(0, 2).map((step) => step.id)).toEqual([
      second.id,
      first.id,
    ]);

    const published = await publish(edited.body as PathBody);
    expect(published).toMatchObject({ version: 3, status: "published" });
    const listed = await f.send("get", "/paths?q=closing", { actor: "reader" });
    expect(listed.body.items).toEqual([
      expect.objectContaining({ id: created.id, stepCount: 3, ownerName: "owner" }),
    ]);
    expect(listed.body.items[0]).not.toHaveProperty("steps");
    const read = await f.send("get", `/paths/${created.id}`, { actor: "reader" });
    expect(read.body).toMatchObject({ status: "published", access: { canManage: false } });

    const archived = await f.send("post", `/paths/${created.id}/archive`, {
      body: { version: published.version },
    });
    expect(archived.body).toMatchObject({ version: 4, status: "archived" });
    expect((archived.body as PathBody).steps).toHaveLength(3);
    expect((await f.send("get", `/paths/${created.id}`, { actor: "reader" })).status).toBe(404);
    expect((await f.send("get", "/paths")).body.items).not.toContainEqual(
      expect.objectContaining({ id: created.id })
    );
    expect((await f.send("get", "/paths?status=archived")).body.items).toContainEqual(
      expect.objectContaining({ id: created.id, status: "archived" })
    );
    const afterArchive = await f.send("patch", `/paths/${created.id}`, {
      body: fields(archived.body as PathBody, { name: "Renamed" }),
    });
    expect(afterArchive.status).toBe(409);
    expect(afterArchive.body.code).toBe("Learning:PATH_ARCHIVED");

    expect(await auditActions(created.id)).toEqual([
      "learning.path.created",
      "learning.path.updated",
      "learning.path.published",
      "learning.path.archived",
    ]);
    const audit = await prisma.auditLog.findFirst({
      where: { tenantId: f.tenantA, entityId: created.id, action: "learning.path.updated" },
    });
    // Field names only: no path name, description or link text in the audit row.
    expect(JSON.stringify(audit)).not.toContain("Opening and closing");
    expect(JSON.stringify(audit)).not.toContain("handbook");
    // The stored path holds references, never a copy of the procedure.
    const stored = await f.repo.getPath(
      { tenantId: f.tenantA, workspaceId: f.workspaceA },
      created.id
    );
    expect(JSON.stringify(stored)).not.toContain("Opening checklist");
    expect(TrainingPathSchema.safeParse(stored).success).toBe(true);
  });

  it("accepts only published procedures that the training owner can open", async () => {
    const draft = await f.draftProcedure("Unfinished procedure");
    const refused = await f.send("post", "/paths", {
      body: { name: "Path", steps: [procedure(draft.id)] },
    });
    expect(refused.status).toBe(400);
    expect(refused.body.code).toBe("Learning:PROCEDURE_NOT_PUBLISHED");

    const retired = await f.publishedProcedure("Retired procedure");
    const kept = await f.publishedProcedure("Kept procedure");
    const path = await create({ steps: [procedure(retired)] });
    await f.archiveProcedure(retired);

    const unknown = randomUUID();
    for (const added of [draft.id, unknown]) {
      const response = await f.send("patch", `/paths/${path.id}`, {
        body: fields(path, { steps: [...fields(path).steps, procedure(added)] }),
      });
      expect(response.status).toBe(400);
      expect(response.body.code).toBe("Learning:PROCEDURE_NOT_PUBLISHED");
    }
    // An archived procedure cannot be added again, and a path containing one cannot be published.
    const other = await create({ name: "Other path" });
    const readd = await f.send("patch", `/paths/${other.id}`, {
      body: fields(other, { steps: [procedure(retired)] }),
    });
    expect(readd.body.code).toBe("Learning:PROCEDURE_NOT_PUBLISHED");
    const blocked = await f.send("post", `/paths/${path.id}/publish`, {
      body: { version: path.version },
    });
    expect(blocked.status).toBe(400);
    expect(blocked.body.code).toBe("Learning:PROCEDURE_NOT_PUBLISHED");

    // The step that is already there stays, so the owner can still edit and replace it.
    const replaced = await f.send("patch", `/paths/${path.id}`, {
      body: fields(path, { steps: [...fields(path).steps, procedure(kept)] }),
    });
    expect(replaced.status).toBe(200);
    expect((replaced.body as PathBody).steps).toEqual([
      expect.objectContaining({ procedureId: retired, available: false, title: null }),
      expect.objectContaining({ procedureId: kept, available: true, title: "Kept procedure" }),
    ]);

    // A training owner without Knowledge access cannot add procedures at all.
    const withoutKnowledge = await f.send("post", "/paths", {
      actor: "ownerWithoutKnowledge",
      body: { name: "Path", steps: [procedure(kept)] },
    });
    expect(withoutKnowledge.body.code).toBe("Learning:PROCEDURE_NOT_PUBLISHED");
    expect(
      (await f.send("get", "/procedure-options", { actor: "ownerWithoutKnowledge" })).body
    ).toEqual({ knowledgeAvailable: false, items: [], limited: false });

    for (const address of ["javascript:alert(1)", "https://user:secret@example.invalid/x"]) {
      const response = await f.send("post", "/paths", {
        body: { name: "Path", steps: [link("Guide", address)] },
      });
      expect(response.status).toBe(400);
    }
    const twice = await f.send("post", "/paths", {
      body: { name: "Path", steps: [procedure(kept), procedure(kept)] },
    });
    expect(twice.body.code).toBe("Learning:DUPLICATE_STEP");
  });

  it("offers published procedures to training owners only", async () => {
    const marker = `Fire drill ${randomUUID()}`;
    const drill = await f.publishedProcedure(marker);
    await f.draftProcedure(`${marker} draft`);
    const options = await f.send("get", `/procedure-options?query=${encodeURIComponent(marker)}`);
    expect(options.body).toEqual({
      knowledgeAvailable: true,
      items: [{ procedureId: drill, title: marker, procedureVersion: 1 }],
      limited: false,
    });
    expect((await f.send("get", "/procedure-options", { actor: "reader" })).status).toBe(403);
    const everything = await f.send("get", "/procedure-options");
    expect(everything.body.items.length).toBeLessThanOrEqual(LEARNING_LIMITS.procedureOptionsMax);
  });

  it("shows a step as unavailable, without its content, to a reader who may not open it", async () => {
    const secret = `Safe combination ${randomUUID()}`;
    const procedureId = await f.publishedProcedure(secret);
    const path = await publish(await create({ steps: [procedure(procedureId), link()] }));

    const hidden = await f.send("get", `/paths/${path.id}`, { actor: "readerWithoutKnowledge" });
    expect(hidden.status).toBe(200);
    expect(hidden.body.steps).toEqual([
      {
        id: path.steps[0].id,
        kind: "procedure",
        procedureId,
        available: false,
        title: null,
        procedureVersion: null,
      },
      { id: path.steps[1].id, ...link() },
    ]);
    expect(JSON.stringify(hidden.body)).not.toContain("Safe combination");
    const list = await f.send("get", "/paths", { actor: "readerWithoutKnowledge" });
    expect(JSON.stringify(list.body)).not.toContain("Safe combination");

    // Knowledge switched off for the tenant hides the step from everyone.
    await f.setAppEnabled("knowledge", f.tenantA, false);
    try {
      const off = await f.send("get", `/paths/${path.id}`);
      expect(off.body.steps[0]).toMatchObject({ available: false, title: null });
    } finally {
      await f.setAppEnabled("knowledge", f.tenantA, true);
    }

    // A republished procedure shows its current title and version; an archived one disappears.
    await f.republishProcedure(procedureId, "Renamed procedure");
    const current = await f.send("get", `/paths/${path.id}`, { actor: "reader" });
    expect(current.body.steps[0]).toMatchObject({
      available: true,
      title: "Renamed procedure",
      procedureVersion: 2,
    });
    await f.archiveProcedure(procedureId);
    const gone = await f.send("get", `/paths/${path.id}`);
    expect(gone.body.steps[0]).toMatchObject({
      available: false,
      title: null,
      procedureVersion: null,
    });
  });

  it("refuses every endpoint without the read permission, the manage permission or the app", async () => {
    const path = await publish(await create());
    const commands = [
      ["post", "/paths", { name: "Path" }],
      ["patch", `/paths/${path.id}`, fields(path, { name: "Renamed" })],
      ["post", `/paths/${path.id}/publish`, { version: path.version }],
      ["post", `/paths/${path.id}/archive`, { version: path.version }],
    ] as const;
    for (const actor of ["writerOnly", "bystander"] as const) {
      for (const route of ["/paths", `/paths/${path.id}`, "/procedure-options"]) {
        expect((await f.send("get", route, { actor })).status).toBe(403);
      }
      for (const [method, route, body] of commands) {
        expect((await f.send(method, route, { actor, body })).status).toBe(403);
      }
    }
    for (const [method, route, body] of commands) {
      expect((await f.send(method, route, { actor: "reader", body })).status).toBe(403);
    }
    expect((await f.send("get", "/paths").set("Authorization", "Bearer nobody")).status).toBe(401);

    await f.setEnabled(f.tenantA, false);
    try {
      expect((await f.send("get", "/paths")).status).toBe(403);
      expect((await f.send("get", `/paths/${path.id}`)).status).toBe(403);
      expect((await f.send("post", "/paths", { body: { name: "Path" } })).status).toBe(403);
    } finally {
      await f.setEnabled(f.tenantA, true);
    }
    const unchanged = await f.send("get", `/paths/${path.id}`);
    expect(unchanged.body).toMatchObject({ version: path.version, name: path.name });
  });

  it("rejects paths of another workspace or tenant on read and write", async () => {
    const path = await publish(await create({ name: `Isolated ${randomUUID()}` }));
    const attempts = [
      { actor: "owner", workspaceId: f.workspaceA2 },
      { actor: "outsider" },
    ] as const;
    for (const options of attempts) {
      expect((await f.send("get", `/paths/${path.id}`, options)).status).toBe(404);
      const list = await f.send("get", "/paths?status=all", options);
      expect(list.status).toBe(200);
      expect(JSON.stringify(list.body)).not.toContain(path.id);
      for (const [method, route, body] of [
        ["patch", `/paths/${path.id}`, fields(path, { name: "Taken over" })],
        ["post", `/paths/${path.id}/publish`, { version: path.version }],
        ["post", `/paths/${path.id}/archive`, { version: path.version }],
      ] as const) {
        expect((await f.send(method, route, { ...options, body })).status).toBe(404);
      }
    }
    // A workspace the caller does not belong to is refused before any lookup.
    expect(
      (await f.send("get", `/paths/${path.id}`, { actor: "outsider", workspaceId: f.workspaceA }))
        .status
    ).toBe(403);
    // A procedure of another workspace cannot be referenced.
    const foreign = await f.publishedProcedure("Other tenant procedure", "outsider");
    const crossed = await f.send("post", "/paths", {
      body: { name: "Path", steps: [procedure(foreign)] },
    });
    expect(crossed.body.code).toBe("Learning:PROCEDURE_NOT_PUBLISHED");
    const unchanged = await f.send("get", `/paths/${path.id}`);
    expect(unchanged.body).toMatchObject({ version: path.version, name: path.name });
  });

  it("replays a repeated command, refuses a reused key and a stale version", async () => {
    const key = randomUUID();
    const body = { name: `Replayed ${randomUUID()}`, steps: [link()] };
    const [first, second] = await Promise.all([
      f.send("post", "/paths", { key, body }),
      f.send("post", "/paths", { key, body }),
    ]);
    expect(first.status).toBe(201);
    expect(second.body).toEqual(first.body);
    const listed = await f.send("get", `/paths?q=${encodeURIComponent(body.name)}`);
    expect(listed.body.total).toBe(1);
    expect(await auditActions(first.body.id)).toEqual(["learning.path.created"]);

    const reused = await f.send("post", "/paths", { key, body: { ...body, name: "Different" } });
    expect(reused.status).toBe(409);
    expect(reused.body.code).toBe("Learning:IDEMPOTENCY_KEY_REUSED");
    // The key belongs to the person who used it: a colleague's same key is a new command.
    const colleague = await f.send("post", "/paths", { actor: "colleague", key, body });
    expect(colleague.status).toBe(201);
    expect(colleague.body.id).not.toBe(first.body.id);

    const path = first.body as PathBody;
    const publishKey = randomUUID();
    const published = await f.send("post", `/paths/${path.id}/publish`, {
      key: publishKey,
      body: { version: path.version },
    });
    const again = await f.send("post", `/paths/${path.id}/publish`, {
      key: publishKey,
      body: { version: path.version },
    });
    expect(again.body).toEqual(published.body);
    expect(again.body.version).toBe(2);

    const stale = await f.send("patch", `/paths/${path.id}`, {
      body: fields(path, { name: "Stale edit" }),
    });
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe("Learning:STALE_VERSION");
    const twice = await f.send("post", `/paths/${path.id}/publish`, {
      body: { version: again.body.version },
    });
    expect(twice.body.code).toBe("Learning:PATH_NOT_DRAFT");

    expect((await f.send("post", "/paths", { key: "not a key!", body })).status).toBe(400);
    const noKey = await f.send("post", "/paths", { body }).unset("Idempotency-Key");
    expect(noKey.status).toBe(400);
  });

  it("moves ownership only to the training owner who takes it", async () => {
    const path = await create({ name: `Owned ${randomUUID()}` });
    const given = await f.send("patch", `/paths/${path.id}`, {
      body: fields(path, { ownerUserId: f.users.colleague }),
    });
    expect(given.status).toBe(400);
    expect(given.body.code).toBe("Learning:OWNER_NOT_ALLOWED");

    const taken = await f.send("patch", `/paths/${path.id}`, {
      actor: "colleague",
      body: fields(path, { ownerUserId: f.users.colleague }),
    });
    expect(taken.status).toBe(200);
    expect(taken.body).toMatchObject({
      version: 2,
      ownerUserId: f.users.colleague,
      ownerName: "colleague",
    });
    // Any training owner may still edit; the owner stays who it is.
    const edited = await f.send("patch", `/paths/${path.id}`, {
      body: fields(taken.body as PathBody, { description: "Checked by the first owner" }),
    });
    expect(edited.body).toMatchObject({ version: 3, ownerUserId: f.users.colleague });
  });

  it("rolls the path back when the audit row cannot be written", async () => {
    const name = `Rolled back ${randomUUID()}`;
    const key = randomUUID();
    f.failNextAuditWrite();
    const failed = await f.send("post", "/paths", { key, body: { name } });
    expect(failed.status).toBe(500);
    expect((await f.send("get", `/paths?q=${encodeURIComponent(name)}`)).body.total).toBe(0);
    // The same key works afterwards: no replay row survived the rollback.
    const retried = await f.send("post", "/paths", { key, body: { name } });
    expect(retried.status).toBe(201);

    const path = retried.body as PathBody;
    f.failNextAuditWrite();
    const failedEdit = await f.send("patch", `/paths/${path.id}`, {
      body: fields(path, { name: "Never saved" }),
    });
    expect(failedEdit.status).toBe(500);
    expect((await f.send("get", `/paths/${path.id}`)).body).toMatchObject({ version: 1, name });
  });

  it("validates input and pages the list", async () => {
    const tag = randomUUID();
    for (const name of ["Bravo", "Alpha", "Charlie"]) {
      await create({ name: `${name} ${tag}` });
    }
    const page = await f.send("get", `/paths?q=${tag}&pageSize=2&page=2`);
    expect(page.body).toMatchObject({ page: 2, pageSize: 2, total: 3 });
    expect(page.body.items.map((item: { name: string }) => item.name)).toEqual([`Charlie ${tag}`]);
    for (const query of ["pageSize=0", `pageSize=${LEARNING_LIMITS.pageSizeMax + 1}`, "x=1"]) {
      expect((await f.send("get", `/paths?${query}`)).status).toBe(400);
    }
    for (const body of [
      { name: " " },
      { name: "Path", grade: "A" },
      { name: "x".repeat(LEARNING_LIMITS.nameMax + 1) },
      {
        name: "Path",
        steps: Array.from({ length: LEARNING_LIMITS.stepsPerPath + 1 }, (_, index) =>
          link("Guide", `https://example.invalid/${index}`)
        ),
      },
    ]) {
      expect((await f.send("post", "/paths", { body })).status).toBe(400);
    }
    expect((await f.send("get", `/paths/${randomUUID()}`)).status).toBe(404);
  });
});
