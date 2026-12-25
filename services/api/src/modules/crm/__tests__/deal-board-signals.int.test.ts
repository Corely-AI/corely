import { afterAll, beforeAll, expect, it, vi } from "vitest";
import request from "supertest";
import {
  ACTIVITY_REPO_PORT,
  type ActivityRepoPort,
} from "../application/ports/activity-repository.port";
import {
  ROLE_PERMISSION_GRANT_REPOSITORY_TOKEN,
  type RolePermissionGrantRepositoryPort,
} from "../../identity/application/ports/role-permission-grant-repository.port";
import { createPipelineTestContext, type PipelineTestContext } from "./crm-pipeline-test-context";

vi.setConfig({ hookTimeout: 120_000 });

let context: PipelineTestContext;
beforeAll(async () => {
  context = await createPipelineTestContext();
});
afterAll(async () => {
  await context?.close();
});

it("returns the earliest authorized scheduled activity for each deal in a scoped batch", async () => {
  const rep = await context.organization("board-signals");
  const outsider = await context.organization("board-signals-outsider");
  const api = request(context.app.getHttpServer());
  const customer = await api
    .post("/customers")
    .set(rep.auth)
    .send({ displayName: "Canal Books" })
    .expect(201);
  const partyId = String(customer.body.id);
  const titles = ["Renewal", "Expansion", "Unrequested deal"];
  const [renewalId, expansionId] = await Promise.all(
    titles.map(async (title) => {
      const deal = await api.post("/crm/deals").set(rep.auth).send({ title, partyId }).expect(201);
      return String(deal.body.id);
    })
  );
  for (const [subject, dueAt] of [
    ["Unscheduled", undefined],
    ["Later task", "2026-03-05T12:00:00.000Z"],
    ["First task", "2026-03-04T12:00:00.000Z"],
  ] as const) {
    await api
      .post("/crm/activities")
      .set(rep.auth)
      .send({ type: "TASK", dealId: renewalId, subject, dueAt })
      .expect(201);
  }
  await api
    .post("/crm/communications/log")
    .set(rep.auth)
    .send({
      channelKey: "email",
      direction: "OUTBOUND",
      subject: "Private mail content",
      dealId: renewalId,
      status: "LOGGED",
    })
    .expect(201);

  const read = (auth: typeof rep.auth, dealIds = [renewalId, expansionId]) =>
    api.post("/crm/deals/board-signals").set(auth).send({ pipelineId: "default", dealIds });
  const result = await read(rep.auth).expect(200);
  expect(result.body.items).toHaveLength(2);
  expect(result.body.items).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        dealId: renewalId,
        customerName: "Canal Books",
        activity: expect.objectContaining({
          next: { subject: "First task", dueAt: "2026-03-04T12:00:00.000Z" },
        }),
      }),
      { dealId: expansionId, customerName: "Canal Books", activity: { next: null, lastAt: null } },
    ])
  );
  expect(JSON.stringify(result.body)).not.toContain("Private mail content");
  expect((await read(outsider.auth).expect(200)).body.items).toEqual([]);
  await read(rep.auth, Array<string>(101).fill(renewalId)).expect(400);

  const future = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
  const scheduled = await api
    .post("/crm/activities")
    .set(rep.auth)
    .send({
      type: "MEETING",
      dealId: expansionId,
      subject: "Expansion review",
      dueAt: future,
      activityDate: future,
    })
    .expect(201);
  expect((await read(rep.auth, [expansionId]).expect(200)).body.items[0].activity).toEqual({
    next: { subject: "Expansion review", dueAt: future },
    lastAt: scheduled.body.updatedAt,
  });

  const activityLookup = vi.spyOn(
    context.module.get<ActivityRepoPort>(ACTIVITY_REPO_PORT),
    "dealBoardActivity"
  );
  activityLookup.mockRejectedValueOnce(new Error("Activity feed unavailable"));
  expect((await read(rep.auth, [renewalId]).expect(200)).body.items).toEqual([
    { dealId: renewalId, customerName: "Canal Books", activity: null },
  ]);
  activityLookup.mockRestore();

  const membership = await context.db.client.membership.findUniqueOrThrow({
    where: { id: rep.membershipId },
  });
  await context.module
    .get<RolePermissionGrantRepositoryPort>(ROLE_PERMISSION_GRANT_REPOSITORY_TOKEN)
    .replaceAll(rep.tenantId, membership.roleId, [{ key: "crm.deals.read", effect: "ALLOW" }]);
  expect((await read(rep.auth, [renewalId]).expect(200)).body.items).toEqual([
    { dealId: renewalId, customerName: null, activity: null },
  ]);
});
