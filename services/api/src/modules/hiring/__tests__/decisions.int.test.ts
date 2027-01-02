import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { HiringRegisterSchema } from "@corely/contracts";
import { database, hiringFixture, type HiringFixture } from "./hiring-fixture";

describe.skipIf(!database)("Hiring interviews and decisions", { timeout: 60000 }, () => {
  let f: HiringFixture;
  beforeAll(async () => {
    f = await hiringFixture();
  }, 60000);
  afterAll(async () => {
    await f?.cleanup();
  });
  async function create() {
    const openingId = (await f.send(f.opening).expect(201)).body.id;
    const { id } = (await f.send({ ...f.person, openingId }).expect(201)).body;
    return { id, openingId };
  }
  it("serializes concurrent moves, rejects skips and stores only one audit per version", async () => {
    const { id } = await create();
    const move = { type: "move", id, stage: "screening", version: 1 };
    await f.send({ ...move, stage: "interview" }).expect(409);
    await f.send(move, "viewer").expect(403);
    await f.send(move, "manager", f.workspaceA2).expect(404);
    const key = randomUUID();
    const responses = await Promise.all([
      f.send(move, "manager", undefined, key),
      f.send(move, "manager", undefined, key),
    ]);
    expect(responses.map((r) => r.status)).toEqual([201, 201]);
    const next = { ...move, stage: "interview", version: 2 };
    const race = await Promise.all([f.send(next), f.send(next)]);
    expect(race.map((r) => r.status).sort()).toEqual([201, 409]);
    const view = HiringRegisterSchema.parse((await f.send()).body);
    const candidate = view.candidates.find((c) => c.id === id);
    expect(candidate).toMatchObject({ stage: "interview", version: 3, decision: null });
    expect(candidate?.history.map((h) => h.stage)).toEqual(["screening", "interview"]);
    expect(candidate?.history[0]).toMatchObject({
      actorId: f.users.manager,
      actorName: "manager",
      at: expect.any(String),
    });
    expect(
      await f.prisma.auditLog.count({
        where: { action: "hiring.move", tenantId: f.tenantA, entityId: id },
      })
    ).toBe(2);
  });
  it("redacts unassigned candidates, other interviews and private fields, never sending a message", async () => {
    const { id, openingId } = await create();
    await f
      .send({ ...f.person, openingId, email: "another@example.invalid", phone: "" })
      .expect(201);
    const schedule = {
      type: "schedule",
      id,
      version: 1,
      at: new Date(Date.now() + 86400000).toISOString(),
      location: "Room 3",
      interviewerIds: [f.users.bystander],
    };
    await f.send({ ...schedule, at: new Date(Date.now() - 60000).toISOString() }).expect(400);
    await f.send(undefined, "bystander").expect(403);
    await f.send({ ...schedule, interviewerIds: [f.users.outsider] }).expect(400);
    await f.send({ ...schedule, send: true, text: "unconfirmed" }).expect(400);
    await f.send(schedule, "viewer").expect(403);
    await f.send(schedule, "manager", f.workspaceA2).expect(404);
    await f.send(schedule).expect(201);
    await f
      .send({
        ...schedule,
        version: 2,
        location: "Other meeting",
        interviewerIds: [f.users.auditor],
      })
      .expect(201);
    const view = HiringRegisterSchema.parse(
      (await f.send(undefined, "bystander").expect(200)).body
    );
    expect(view.candidates).toHaveLength(1);
    expect(view.candidates[0]).toMatchObject({
      id,
      notes: "",
      source: "",
      phone: "",
      email: "",
      history: [],
      documents: [],
      decision: null,
      interviews: [{ location: "Room 3" }],
    });
    expect(view.candidates[0].interviews).toHaveLength(1);
    const events = await f.prisma.outboxEvent.findMany({
      where: { tenantId: f.tenantA, payloadJson: { contains: id } },
    });
    expect(events.map((e) => e.eventType).sort()).toEqual([
      "hiring.addCandidate",
      "hiring.schedule",
      "hiring.schedule",
    ]);
    await f
      .send({ ...f.opening, id: openingId, type: "editOpening", version: 1, status: "closed" })
      .expect(201);
    await f.send(undefined, "bystander").expect(403);
  });
  it.each(["hired", "rejected", "withdrawn"])(
    "records an explicit %s by the authenticated actor",
    async (outcome) => {
      const { id } = await create();
      const decide = { type: "decide", id, version: 1, outcome };
      await f.send(decide, "viewer").expect(403);
      await f.send({ ...decide, actorName: "spoofed" }).expect(400);
      await f.send(decide, "outsider").expect(404);
      await f.send(decide).expect(201);
      await f.send({ ...decide, version: 2 }).expect(409);
      const view = HiringRegisterSchema.parse((await f.send(undefined, "viewer")).body);
      expect(view.candidates.find((c) => c.id === id)?.decision).toMatchObject({
        outcome,
        actorId: f.users.manager,
        actorName: "manager",
        at: expect.any(String),
      });
    }
  );
});
