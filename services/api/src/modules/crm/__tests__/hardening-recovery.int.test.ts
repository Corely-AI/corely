import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { isErr, OUTBOX_PORT, AUDIT_PORT, type OutboxPort, type AuditPort } from "@corely/kernel";
import {
  ACTIVITY_REPO_PORT,
  type ActivityRepoPort,
} from "../application/ports/activity-repository.port";
import { ProcessCommunicationWebhookUseCase } from "../application/use-cases/process-communication-webhook/process-communication-webhook.usecase";
import { createImportTestContext, type ImportTestContext } from "./crm-import-test-context";
vi.setConfig({ hookTimeout: 120_000, testTimeout: 120_000 });
describe("CRM hardening and recovery (PostgreSQL)", () => {
  let t: ImportTestContext;
  beforeAll(async () => {
    t = await createImportTestContext();
  });
  afterAll(async () => {
    await t?.close();
  });
  it("returns controlled validation for missing Activity associations and preserves valid linked creation", async () => {
    const owner = await t.org("activity-validation");
    for (const type of ["NOTE", "TASK", "CALL", "MEETING", "COMMUNICATION"]) {
      await t.api
        .post("/crm/activities")
        .set(owner.auth)
        .send({
          type,
          subject: "Unlinked input",
          ...(type === "COMMUNICATION" ? { channelKey: "email", direction: "OUTBOUND" } : {}),
        })
        .expect(400);
    }
    expect(await t.db.client.activity.count({ where: { tenantId: owner.tenantId } })).toBe(0);
    const partyId = (
      await t.api.post("/customers").set(owner.auth).send({ displayName: "Valid link" }).expect(201)
    ).body.id as string;
    await t.api
      .post("/crm/activities")
      .set(owner.auth)
      .send({ type: "NOTE", subject: "Valid linked note", partyId })
      .expect(201);
    expect(await t.db.client.activity.count({ where: { tenantId: owner.tenantId } })).toBe(1);
  });
  it("rolls a failed callback back before retry, then deduplicates and preserves newer status", async () => {
    const owner = await t.org("callback-recovery");
    const partyId = (
      await t.api
        .post("/customers")
        .set(owner.auth)
        .send({ displayName: "Recovery identity" })
        .expect(201)
    ).body.id as string;
    const activityId = (
      await t.api
        .post("/crm/activities")
        .set(owner.auth)
        .send({
          type: "COMMUNICATION",
          subject: "Recovery communication",
          partyId,
          channelKey: "email",
          direction: "OUTBOUND",
          providerKey: "example",
          externalMessageId: "recovery-message",
        })
        .expect(201)
    ).body.id as string;
    const callback = t.module.get(ProcessCommunicationWebhookUseCase),
      repo = t.module.get<ActivityRepoPort>(ACTIVITY_REPO_PORT);
    const ctx = { tenantId: owner.tenantId, userId: "system-worker" };
    const input = {
      tenantId: owner.tenantId,
      providerKey: "example",
      channelKey: "email",
      externalMessageId: "recovery-message",
      eventType: "delivered",
      eventTimestamp: "2026-12-01T10:00:00.000Z",
      status: "DELIVERED" as const,
      payload: { harmless: true },
    };
    const update = vi
      .spyOn(repo, "update")
      .mockRejectedValueOnce(new Error("Synthetic callback write failure"));
    try {
      await expect(callback.execute(input, ctx)).rejects.toThrow(
        "Synthetic callback write failure"
      );
    } finally {
      update.mockRestore();
    }
    expect(
      await t.db.client.communicationWebhookEvent.count({ where: { tenantId: owner.tenantId } })
    ).toBe(0);
    expect(
      (await t.db.client.activity.findUniqueOrThrow({ where: { id: activityId } }))
        .communicationStatus
    ).toBe("LOGGED");
    const replies = await Promise.all([callback.execute(input, ctx), callback.execute(input, ctx)]);
    expect(replies.every((reply) => !isErr(reply))).toBe(true);
    expect(
      await t.db.client.auditLog.count({
        where: { tenantId: owner.tenantId, action: "crm.communication.webhook.applied" },
      })
    ).toBe(1);
    expect(
      await t.db.client.outboxEvent.count({
        where: { tenantId: owner.tenantId, eventType: "crm.communication.status.changed" },
      })
    ).toBe(1);
    expect(
      await t.db.client.communicationWebhookEvent.count({ where: { tenantId: owner.tenantId } })
    ).toBe(1);
    expect(
      (await t.db.client.activity.findUniqueOrThrow({ where: { id: activityId } }))
        .communicationStatus
    ).toBe("DELIVERED");
    expect(
      isErr(
        await callback.execute(
          {
            ...input,
            eventType: "read",
            eventTimestamp: "2026-12-01T11:00:00.000Z",
            status: "READ",
          },
          ctx
        )
      )
    ).toBe(false);
    expect(
      isErr(
        await callback.execute(
          {
            ...input,
            eventType: "sent",
            eventTimestamp: "2026-12-01T09:00:00.000Z",
            status: "SENT",
          },
          ctx
        )
      )
    ).toBe(false);
    expect(
      (await t.db.client.activity.findUniqueOrThrow({ where: { id: activityId } }))
        .communicationStatus
    ).toBe("READ");
  });
  it.each(["audit", "outbox"] as const)(
    "rolls all callback writes back when %s fails, then replays successfully",
    async (failure) => {
      const owner = await t.org("callback-" + failure);
      const partyId = (
        await t.api
          .post("/customers")
          .set(owner.auth)
          .send({ displayName: "Rollback identity" })
          .expect(201)
      ).body.id as string;
      const externalMessageId = "rollback-" + failure;
      const activityId = (
        await t.api
          .post("/crm/activities")
          .set(owner.auth)
          .send({
            type: "COMMUNICATION",
            subject: "Rollback communication",
            partyId,
            channelKey: "email",
            direction: "OUTBOUND",
            providerKey: "example",
            externalMessageId,
          })
          .expect(201)
      ).body.id as string;
      const input = {
        tenantId: owner.tenantId,
        providerKey: "example",
        channelKey: "email",
        externalMessageId,
        eventType: "delivered",
        eventTimestamp: "2026-12-01T10:00:00.000Z",
        status: "DELIVERED" as const,
        payload: { privateBody: "Exclude from audit and outbox" },
      };
      const spies =
        failure === "audit"
          ? [...new Set(t.module.get<AuditPort>(AUDIT_PORT, { each: true }))].map((port) => {
              const log = port.log.bind(port);
              return vi.spyOn(port, "log").mockImplementation(async (event, tx) => {
                if (event.action === "crm.communication.webhook.applied")
                  throw new Error("Synthetic recovery failure");
                return log(event, tx);
              });
            })
          : [...new Set(t.module.get<OutboxPort>(OUTBOX_PORT, { each: true }))].map((port) => {
              const enqueue = port.enqueue.bind(port);
              return vi.spyOn(port, "enqueue").mockImplementation(async (event, tx) => {
                if (event.eventType === "crm.communication.status.changed")
                  throw new Error("Synthetic recovery failure");
                return enqueue(event, tx);
              });
            });
      const callback = t.module.get(ProcessCommunicationWebhookUseCase);
      const ctx = { tenantId: owner.tenantId, userId: "system-worker" };
      try {
        await expect(callback.execute(input, ctx)).rejects.toThrow("Synthetic recovery failure");
      } finally {
        spies.forEach((spy) => spy.mockRestore());
      }
      expect(
        await t.db.client.communicationWebhookEvent.count({ where: { tenantId: owner.tenantId } })
      ).toBe(0);
      expect(
        await t.db.client.auditLog.count({
          where: { tenantId: owner.tenantId, action: "crm.communication.webhook.applied" },
        })
      ).toBe(0);
      expect(
        await t.db.client.outboxEvent.count({
          where: { tenantId: owner.tenantId, eventType: "crm.communication.status.changed" },
        })
      ).toBe(0);
      expect(
        (await t.db.client.activity.findUniqueOrThrow({ where: { id: activityId } }))
          .communicationStatus
      ).toBe("LOGGED");
      expect(isErr(await callback.execute(input, ctx))).toBe(false);
      const tied = await Promise.all([
        callback.execute({ ...input, eventType: "sent", status: "SENT" }, ctx),
        callback.execute({ ...input, eventType: "read", status: "READ" }, ctx),
      ]);
      expect(tied.every((reply) => !isErr(reply))).toBe(true);
      expect(
        (await t.db.client.activity.findUniqueOrThrow({ where: { id: activityId } }))
          .communicationStatus
      ).toBe("READ");
      const facts = await t.db.client.outboxEvent.findMany({
        where: { tenantId: owner.tenantId, eventType: "crm.communication.status.changed" },
      });
      expect(facts).toHaveLength(2);
      expect(JSON.stringify(facts)).not.toContain("Exclude from audit");
      const audits = await t.db.client.auditLog.findMany({
        where: { tenantId: owner.tenantId, action: "crm.communication.webhook.applied" },
      });
      expect(audits).toHaveLength(3);
      expect(JSON.stringify(audits)).not.toContain("Exclude from audit");
    }
  );
});
