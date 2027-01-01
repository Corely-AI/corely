import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { HiringRegisterSchema } from "@corely/contracts";
import { database, hiringFixture, type HiringFixture } from "./hiring-fixture";

describe.skipIf(!database)("Hiring register", { timeout: 60000 }, () => {
  let f: HiringFixture;
  beforeAll(async () => {
    f = await hiringFixture();
  }, 60000);
  afterAll(async () => {
    await f?.cleanup();
  });
  it("requires active membership, an enabled app and a recruiter grant to create or edit", async () => {
    await f.send(undefined, "bystander").expect(403);
    await f.send(f.opening, "viewer").expect(403);
    await f.send({ ...f.opening, ownerId: f.users.outsider }).expect(400);
    await f.send(f.opening, "manager", f.workspaceB).expect(403);
    await f.setAppEnabled("hiring", f.tenantA, false);
    try {
      await f.send().expect(403);
      await f.send(f.opening).expect(403);
    } finally {
      await f.setAppEnabled("hiring", f.tenantA, true);
    }
    const { id } = (await f.send(f.opening).expect(201)).body;
    const close = {
      ...f.opening,
      type: "editOpening",
      version: 1,
      id,
      status: "closed",
      title: "Design lead",
    };
    await f.send(close, "viewer").expect(403);
    await f.send(close, "manager", f.workspaceA2).expect(404);
    await f.send(close).expect(201);
    await f.send(close).expect(409);
    await f.send({ ...f.person, openingId: id }).expect(409);
    await f.send({ ...close, version: 2, status: "archived" }).expect(201);
    await f.send({ ...close, version: 3, status: "open" }).expect(409);
  });
  it("isolates openings, duplicate contacts, replay and private downloads", async () => {
    const openingId = (await f.send(f.opening).expect(201)).body.id;
    const other = (await f.send({ ...f.opening, managerId: f.users.auditor }).expect(201)).body.id;
    const add = { ...f.person, openingId };
    await f.send(add, "viewer").expect(403);
    await f.send(add, "manager", f.workspaceA2).expect(404);
    await f.send(add, "outsider").expect(404);
    const responses = await Promise.all([
      f.send(add),
      f.send({ ...add, email: add.email.toUpperCase(), phone: "" }),
    ]);
    expect(responses.map((r) => r.status).sort()).toEqual([201, 409]);
    const id = responses.find((r) => r.status === 201)?.body.id;
    const key = randomUUID();
    await f.send({ ...add, openingId: other }, "manager", undefined, key).expect(201);
    await f.send({ ...add, openingId: other }, "manager", undefined, key).expect(201);
    await f.send(add, "manager", undefined, key).expect(409);
    await f
      .send({ ...add, openingId: other, email: "different@example.invalid", phone: "0049-654321" })
      .expect(409);
    const upload = {
      type: "uploadDocument",
      version: 1,
      id,
      filename: "resume.pdf",
      base64: Buffer.from("%PDF-1.6 test").toString("base64"),
    };
    await f.send(upload, "viewer").expect(403);
    await f.send(upload, "manager", f.workspaceA2).expect(404);
    await f.send(upload).expect(201);
    const view = HiringRegisterSchema.parse((await f.send(undefined, "viewer").expect(200)).body);
    expect(view.candidates).toHaveLength(1);
    expect(view.candidates[0]).toMatchObject({ name: add.name, id });
    const path = `/candidates/${id}/documents/${view.candidates[0].documents[0].id}`;
    const result = await f.send(undefined, "viewer", undefined, undefined, path).expect(200);
    expect(result.body.toString("base64")).toBe(upload.base64);
    await f.send(undefined, "auditor", undefined, undefined, path).expect(404);
    await f.send(undefined, "bystander", undefined, undefined, path).expect(403);
    for (const [actor, workspace] of [
      ["manager", f.workspaceA2],
      ["outsider", f.workspaceB],
    ] as const) {
      await f.send(undefined, actor, workspace, undefined, path).expect(404);
      expect((await f.send(undefined, actor, workspace)).body).toMatchObject({
        openings: [],
        candidates: [],
      });
    }
    expect(await f.prisma.document.count({ where: { tenantId: f.tenantA } })).toBe(0);
    const logs = await f.prisma.auditLog.findMany({ where: { tenantId: f.tenantA, entityId: id } });
    expect(logs).toHaveLength(3);
    const events = await f.prisma.outboxEvent.findMany({
      where: { tenantId: f.tenantA, eventType: "hiring.addCandidate" },
    });
    expect(events).toHaveLength(2);
    for (const value of [add.name, add.email, add.notes, upload.filename]) {
      expect(JSON.stringify({ logs, events })).not.toContain(value);
    }
  });
  it("rolls back changes and receipts on audit failure", async () => {
    const key = randomUUID();
    const before = (await f.send()).body.openings.length;
    f.failNextAuditWrite();
    await f.send(f.opening, "manager", undefined, key).expect(500);
    expect((await f.send()).body.openings).toHaveLength(before);
    await f.send(f.opening, "manager", undefined, key).expect(201);
  });
});
