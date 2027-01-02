import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { HiringRegisterSchema } from "@corely/contracts";
import { HiringRetentionHandler } from "../../background/runtime/modules/outbox/hiring-retention.handler";
import { database, hiringFixture, type HiringFixture } from "./hiring-fixture";

describe.skipIf(!database)("Hiring handoff and erasure", { timeout: 90000 }, () => {
  let f: HiringFixture;
  beforeAll(async () => {
    f = await hiringFixture();
  }, 90000);
  afterAll(async () => {
    await f?.cleanup();
  });
  async function create() {
    const openingId = (await f.send(f.opening).expect(201)).body.id;
    const { id } = (await f.send({ ...f.person, openingId }).expect(201)).body;
    return { id, openingId };
  }
  async function view(id: string) {
    return HiringRegisterSchema.parse((await f.send().expect(200)).body).candidates.find(
      (c) => c.id === id
    );
  }
  const scope = () => ({ tenantId: f.tenantA, workspaceId: f.workspaceA });
  const upload = (id: string) =>
    f
      .send({
        type: "uploadDocument",
        version: 1,
        id,
        filename: "cv.pdf",
        base64: Buffer.from("%PDF-1.6 test").toString("base64"),
      })
      .expect(201);
  it("reclaims bytes left by a failed upload without erasing the application", async () => {
    const { id } = await create();
    f.failNextAuditWrite();
    vi.spyOn(f.objects, "deleteObjectsByPrefix").mockRejectedValueOnce(
      new Error("cleanup offline")
    );
    await f
      .send({
        type: "uploadDocument",
        version: 1,
        id,
        filename: "cv.pdf",
        base64: Buffer.from("%PDF-1.6 test").toString("base64"),
      })
      .expect(500);
    expect(f.objects.objects.size).toBe(1);
    const job = await f.prisma.outboxEvent.findFirstOrThrow({
      where: {
        tenantId: f.tenantA,
        eventType: "hiring.retention.due",
        payloadJson: { contains: id },
      },
    });
    const handler = new HiringRetentionHandler(f.retention);
    await handler.handle({
      id: job.id,
      tenantId: f.tenantA,
      eventType: job.eventType,
      payload: JSON.parse(job.payloadJson),
    });
    // An early (or unrelated) cleanup must leave live upload leases alone.
    expect(f.objects.objects.size).toBe(1);
    await f.retention.run(scope(), id, new Date(Date.now() + 3601000));
    expect(f.objects.objects.size).toBe(0);
    expect(await view(id)).toMatchObject({ version: 1, documents: [], decision: null });
  });
  it("confirms one real staff creation with no private fields and retains People on erasure", async () => {
    const { id } = await create();
    const action = {
      type: "handoff",
      id,
      version: 1,
      confirmed: true,
      displayName: f.person.name,
      jobTitle: f.opening.title,
    };
    await f.send(action).expect(409);
    await f.send({ type: "decide", id, version: 1, outcome: "hired" }).expect(201);
    const body = { ...action, version: 2 };
    await f.send({ ...body, confirmed: false }).expect(400);
    await f.send(body, "viewer").expect(403);
    await f.send(body, "manager", f.workspaceA2).expect(404);
    await f.setPeopleEnabled(f.tenantA, false);
    try {
      await f.send(body).expect(403);
    } finally {
      await f.setPeopleEnabled(f.tenantA, true);
    }
    const where = {
      tenantId: f.tenantA,
      moduleId: "people",
      scope: "workspace:" + f.workspaceA + ":profiles",
    };
    expect(await f.prisma.extKv.count({ where })).toBe(0);
    const key = randomUUID();
    await Promise.all([
      f.send(body, "manager", undefined, key).expect(201),
      f.send(body, "manager", undefined, key).expect(201),
    ]);
    await f.send({ ...body, version: 3 }).expect(409);
    const candidate = await view(id);
    const profiles = await f.prisma.extKv.findMany({ where });
    expect(profiles).toHaveLength(1);
    expect(candidate?.staffId).toBeTruthy();
    const assigned = HiringRegisterSchema.parse(
      (await f.send(undefined, "viewer").expect(200)).body
    );
    expect(assigned.candidates.find((c) => c.id === id)).toMatchObject({ staffId: null });
    expect(JSON.stringify(assigned)).not.toContain(candidate?.staffId);
    expect(profiles[0].value).toMatchObject({
      id: candidate?.staffId,
      displayName: action.displayName,
      jobTitle: action.jobTitle,
      partyId: null,
      accountId: null,
    });
    expect(JSON.stringify(profiles)).not.toContain(f.person.email);
    await f.send({ type: "erase", id, version: 3, confirmed: true }).expect(201);
    expect(await view(id)).toBeUndefined();
    expect(await f.prisma.extKv.count({ where })).toBe(1);
  });
  it("schedules per workspace and erases once even after a storage interruption and app disable", async () => {
    const { id } = await create();
    await upload(id);
    await f.send({ type: "setRetention", days: 0 }).expect(400);
    await f.send({ type: "setRetention", days: 2 }, "viewer").expect(403);
    await f.send({ type: "setRetention", days: 2 }).expect(201);
    expect((await f.send(undefined, "manager", f.workspaceA2)).body.retentionDays).toBe(30);
    await f.send({ type: "decide", id, version: 2, outcome: "rejected" }).expect(201);
    const closed = await view(id);
    if (!closed?.decision || !closed.retentionAt) {
      throw new Error("Missing retention deadline");
    }
    const due = new Date(closed.retentionAt);
    expect(due.getTime() - Date.parse(closed.decision.at)).toBe(2 * 86400000);
    const job = await f.prisma.outboxEvent.findFirstOrThrow({
      where: { tenantId: f.tenantA, eventType: "hiring.retention.due", availableAt: due },
    });
    expect(JSON.parse(job.payloadJson)).toEqual({ workspaceId: f.workspaceA, id });
    const handler = new HiringRetentionHandler(f.retention);
    await handler.handle({
      id: job.id,
      tenantId: f.tenantA,
      eventType: job.eventType,
      payload: JSON.parse(job.payloadJson),
    });
    await f.retention.run({ ...scope(), workspaceId: f.workspaceA2 }, id, due);
    expect(await view(id)).toEqual(closed);
    const clock = vi.spyOn(Date, "now").mockReturnValue(due.getTime());
    try {
      expect(await view(id)).toBeUndefined();
      const path = "/candidates/" + id + "/documents/" + closed.documents[0].id;
      for (const actor of ["manager", "viewer"] as const) {
        await f.send(undefined, actor, undefined, undefined, path).expect(404);
        expect((await f.send(undefined, actor).expect(200)).body.candidates).not.toContainEqual(
          expect.objectContaining({ id })
        );
      }
      expect(f.objects.objects.size).toBe(1);
    } finally {
      clock.mockRestore();
    }
    await f.setAppEnabled("hiring", f.tenantA, false);
    try {
      vi.spyOn(f.objects, "deleteObjectsByPrefix").mockRejectedValueOnce(
        new Error("storage interrupted")
      );
      await expect(f.retention.run(scope(), id, due)).rejects.toThrow("storage interrupted");
      expect(f.objects.objects.size).toBe(1);
      await f.retention.run(scope(), id, due);
      await f.retention.run(scope(), id, due);
    } finally {
      await f.setAppEnabled("hiring", f.tenantA, true);
    }
    expect(f.objects.objects.size).toBe(0);
    expect(await view(id)).toBeUndefined();
    const audits = await f.prisma.auditLog.findMany({
      where: { tenantId: f.tenantA, entityId: id, action: "hiring.erase" },
    });
    expect(audits).toHaveLength(1);
    expect(JSON.stringify(audits)).not.toContain(f.person.name);
  });
  it("closes undecided applications without inferring an outcome and supports earlier deletion", async () => {
    const { id, openingId } = await create();
    await upload(id);
    await f
      .send({ ...f.opening, type: "editOpening", version: 1, id: openingId, status: "archived" })
      .expect(201);
    expect(await view(id)).toMatchObject({ decision: null, retentionAt: expect.any(String) });
    const erase = { type: "erase", id, version: 3, confirmed: true };
    await f.send(erase, "viewer").expect(403);
    await f.send(erase, "outsider").expect(404);
    await f.send({ ...erase, confirmed: false }).expect(400);
    const key = randomUUID();
    await f.send(erase, "manager", undefined, key).expect(201);
    await f.send(erase, "manager", undefined, key).expect(201);
    expect(f.objects.objects.size).toBe(0);
    expect(await view(id)).toBeUndefined();
  });
});
