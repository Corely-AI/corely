import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { AUDIT_PORT, type AuditPort } from "@corely/kernel";
import { CrmFollowUpRuleSchema } from "@corely/contracts";
import { createImportTestContext, type ImportTestContext } from "./crm-import-test-context";
import { CrmFollowUpTriggerService } from "../application/services/crm-follow-up-trigger.service";
import { createCrmOperationalHandlers } from "../../background/runtime/modules/crm/crm-operational.handlers";
import {
  ROLE_PERMISSION_GRANT_REPOSITORY_TOKEN,
  type RolePermissionGrantRepositoryPort,
} from "../../identity/application/ports/role-permission-grant-repository.port";
vi.setConfig({ hookTimeout: 120_000, testTimeout: 120_000 });
describe("Opt-in won-deal follow-up consumer (PostgreSQL)", () => {
  let t: ImportTestContext;
  beforeAll(async () => {
    t = await createImportTestContext();
  });
  afterAll(async () => {
    await t?.close();
  });
  async function fixture(label: string, enable = true) {
    const owner = await t.org(label);
    const partyId = (
      await t.api
        .post("/customers")
        .set(owner.auth)
        .send({ displayName: "Trigger identity" })
        .expect(201)
    ).body.id as string;
    const dealId = (
      await t.api
        .post("/crm/deals")
        .set(owner.auth)
        .send({ title: "Won handoff", partyId })
        .expect(201)
    ).body.id as string;
    if (enable)
      await t.api
        .post("/crm/reports/follow-up-rule")
        .set(owner.auth)
        .send({
          expectedVersion: 0,
          confirmed: true,
          idempotencyKey: "enable",
          enabled: true,
          subject: "Schedule handoff",
          dueDays: 2,
        })
        .expect(201);
    return { ...owner, dealId };
  }
  async function win(owner: Awaited<ReturnType<typeof fixture>>) {
    await t.api
      .post("/crm/deals/" + owner.dealId + "/mark-won")
      .set(owner.auth)
      .send({})
      .expect(201);
    const event = await t.db.client.outboxEvent.findFirstOrThrow({
      where: { tenantId: owner.tenantId, eventType: "crm.deal.won" },
    });
    return {
      id: event.id,
      tenantId: event.tenantId,
      eventType: event.eventType,
      payload: JSON.parse(event.payloadJson) as unknown,
    };
  }
  function handler() {
    return createCrmOperationalHandlers(t.module.get(CrmFollowUpTriggerService)).find(
      (item) => item.eventType === "crm.deal.won"
    )!;
  }
  it("uses a real won event and creates one deterministic follow-up across duplicate delivery", async () => {
    const owner = await fixture("trigger-once"),
      event = await win(owner);
    await Promise.all([
      handler().handle(event),
      handler().handle({ ...event, id: "another-delivery" }),
    ]);
    const tasks = await t.db.client.activity.findMany({
      where: { tenantId: owner.tenantId, type: "TASK" },
    });
    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toMatchObject({
      dealId: owner.dealId,
      subject: "Schedule handoff: Won handoff",
      assignedToUserId: owner.userId,
    });
    const source = event.payload as { occurredAt: string };
    expect(tasks[0].dueAt?.toISOString()).toBe(
      new Date(Date.parse(source.occurredAt) + 2 * 86400000).toISOString()
    );
    expect(
      await t.db.client.outboxEvent.count({
        where: { tenantId: owner.tenantId, eventType: "crm.follow-up.trigger.applied" },
      })
    ).toBe(1);
    const policy = CrmFollowUpRuleSchema.parse(
      (await t.api.get("/crm/reports/follow-up-rule").set(owner.auth).expect(200)).body
    );
    await t.api
      .post("/crm/reports/follow-up-rule")
      .set(owner.auth)
      .send({
        expectedVersion: policy.version,
        confirmed: true,
        idempotencyKey: "pause",
        enabled: false,
        subject: policy.subject,
        dueDays: policy.dueDays,
      })
      .expect(201);
    await handler().handle(event);
    expect(
      await t.db.client.activity.count({ where: { tenantId: owner.tenantId, type: "TASK" } })
    ).toBe(1);
  });
  it("does not execute without consent, for an outdated source version, or after owner permission revocation", async () => {
    const disabled = await fixture("trigger-disabled", false);
    await handler().handle(await win(disabled));
    expect(await t.db.client.activity.count({ where: { tenantId: disabled.tenantId } })).toBe(0);
    const stale = await fixture("trigger-stale"),
      event = await win(stale);
    await handler().handle({
      ...event,
      payload: { ...(event.payload as Record<string, unknown>), version: 0 },
    });
    expect(await t.db.client.activity.count({ where: { tenantId: stale.tenantId } })).toBe(0);
    const revoked = await fixture("trigger-revoked"),
      deniedEvent = await win(revoked);
    const member = await t.db.client.membership.findUniqueOrThrow({
      where: { id: revoked.membershipId },
    });
    await t.module
      .get<RolePermissionGrantRepositoryPort>(ROLE_PERMISSION_GRANT_REPOSITORY_TOKEN)
      .replaceAll(revoked.tenantId, member.roleId, [{ key: "crm.deals.read", effect: "ALLOW" }]);
    await handler().handle(deniedEvent);
    expect(await t.db.client.activity.count({ where: { tenantId: revoked.tenantId } })).toBe(0);
    await t.api.get("/crm/reports/follow-up-rule").set(revoked.auth).expect(403);
  });
  it("rolls back activity and applied fact after audit failure, then retries safely; legacy facts are inert", async () => {
    const owner = await fixture("trigger-rollback"),
      event = await win(owner);
    const spies = [...new Set(t.module.get<AuditPort>(AUDIT_PORT, { each: true }))].map((port) => {
      const log = port.log.bind(port);
      return vi.spyOn(port, "log").mockImplementation(async (entry, tx) => {
        if (entry.action === "crm.follow-up.trigger.applied")
          throw new Error("Synthetic audit failure");
        return log(entry, tx);
      });
    });
    try {
      await expect(handler().handle(event)).rejects.toThrow("Synthetic audit failure");
    } finally {
      spies.forEach((spy) => spy.mockRestore());
    }
    expect(await t.db.client.activity.count({ where: { tenantId: owner.tenantId } })).toBe(0);
    await handler().handle(event);
    expect(
      await t.db.client.activity.count({ where: { tenantId: owner.tenantId, type: "TASK" } })
    ).toBe(1);
    await handler().handle({ ...event, payload: { dealId: owner.dealId } });
    expect(
      await t.db.client.activity.count({ where: { tenantId: owner.tenantId, type: "TASK" } })
    ).toBe(1);
  });
});
