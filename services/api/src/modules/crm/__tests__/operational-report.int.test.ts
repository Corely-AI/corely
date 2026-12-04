import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { CrmOperationalReportSchema } from "@corely/contracts";
import { createImportTestContext, type ImportTestContext } from "./crm-import-test-context";
import {
  ROLE_PERMISSION_GRANT_REPOSITORY_TOKEN,
  type RolePermissionGrantRepositoryPort,
} from "../../identity/application/ports/role-permission-grant-repository.port";
vi.setConfig({ hookTimeout: 120_000, testTimeout: 120_000 });
describe("Authoritative CRM operational report (PostgreSQL)", () => {
  let t: ImportTestContext;
  beforeAll(async () => {
    t = await createImportTestContext();
  });
  afterAll(async () => {
    await t?.close();
  });
  const range = {
    pipelineId: "default",
    from: "2026-11-01T00:00:00.000Z",
    to: "2026-12-01T00:00:00.000Z",
  };
  it("counts beyond list caps, respects UTC boundaries and isolates currency/pipeline/owner/tenant", async () => {
    const owner = await t.org("report-aggregates"),
      foreign = await t.org("report-foreign");
    const partyId = (
      await t.api
        .post("/customers")
        .set(owner.auth)
        .send({ displayName: "Report identity" })
        .expect(201)
    ).body.id as string;
    const createdAt = new Date(range.from);
    const open = Array.from({ length: 110 }, (_, index) => ({
      id: randomUUID(),
      tenantId: owner.tenantId,
      partyId,
      title: "Open " + index,
      stageId: index < 100 ? "lead" : "proposal",
      currency: index % 2 ? "eur" : "EUR",
      amountCents: index < 100 ? 10000 : null,
      status: "OPEN" as const,
      ownerUserId: index < 100 ? owner.userId : null,
      createdAt,
      notes: "Secret deal note",
    }));
    const won = Array.from({ length: 5 }, (_, index) => ({
      id: randomUUID(),
      tenantId: owner.tenantId,
      partyId,
      title: "Won " + index,
      stageId: "won",
      currency: "GBP",
      amountCents: 20000,
      status: "WON" as const,
      wonAt: new Date("2026-11-20T12:00:00Z"),
      createdAt,
    }));
    const lost = Array.from({ length: 3 }, (_, index) => ({
      id: randomUUID(),
      tenantId: owner.tenantId,
      partyId,
      title: "Lost " + index,
      stageId: "lost",
      currency: "GBP",
      amountCents: 5000,
      status: "LOST" as const,
      lostAt: new Date("2026-11-25T12:00:00Z"),
      createdAt,
    }));
    await t.db.client.deal.createMany({
      data: [
        ...open,
        ...won,
        ...lost,
        {
          id: randomUUID(),
          tenantId: owner.tenantId,
          partyId,
          title: "Exclusive upper boundary",
          stageId: "won",
          status: "WON",
          currency: "USD",
          amountCents: 999,
          wonAt: new Date(range.to),
          createdAt: new Date(range.to),
        },
        {
          id: randomUUID(),
          tenantId: owner.tenantId,
          partyId,
          title: "Other pipeline",
          pipelineId: "other",
          stageId: "lead",
          amountCents: 999,
          createdAt,
        },
      ],
    });
    await t.db.client.activity.createMany({
      data: [0, 1].map((index) => ({
        tenantId: owner.tenantId,
        dealId: open[index].id,
        type: "TASK" as const,
        subject: "Private task subject",
        dueAt: new Date("2026-11-28T00:00:00Z"),
      })),
    });
    const read = await t.api
      .get("/crm/reports/operational")
      .set(owner.auth)
      .query(range)
      .expect(200);
    const report = CrmOperationalReportSchema.parse(read.body);
    expect(report.totals).toEqual({
      created: 118,
      won: 5,
      lost: 3,
      currentOpen: 110,
      overdueTasks: 2,
      winRate: 5 / 8,
    });
    expect(report.currencies).toHaveLength(2);
    expect(report.currencies.find((row) => row.currency === "EUR")).toMatchObject({
      created: { count: 110, valueCents: 1000000, missingAmounts: 10, overflow: false },
      currentOpen: { count: 110, valueCents: 1000000, missingAmounts: 10 },
    });
    expect(report.currencies.find((row) => row.currency === "GBP")).toMatchObject({
      won: { count: 5, valueCents: 100000 },
      lost: { count: 3, valueCents: 15000 },
    });
    expect(report.stages).toEqual(
      expect.arrayContaining([
        { id: "lead", name: expect.any(String), currentOpen: 100 },
        { id: "proposal", name: expect.any(String), currentOpen: 10 },
      ])
    );
    expect(report.inactiveDeals).toHaveLength(10);
    expect(report.hasMoreInactive).toBe(true);
    expect(JSON.stringify(read.body)).not.toMatch(/Secret deal note|Private task subject/);
    const own = CrmOperationalReportSchema.parse(
      (
        await t.api
          .get("/crm/reports/operational")
          .set(owner.auth)
          .query({ ...range, ownerUserId: owner.userId })
          .expect(200)
      ).body
    );
    expect(own.totals.currentOpen).toBe(100);
    const other = CrmOperationalReportSchema.parse(
      (await t.api.get("/crm/reports/operational").set(foreign.auth).query(range).expect(200)).body
    );
    expect(other.totals.created).toBe(0);
    await t.api
      .get("/crm/reports/operational")
      .set(owner.auth)
      .query({ ...range, tenantId: foreign.tenantId })
      .expect(400);
  });
  it("shows defined empty metrics, rejects invalid windows and enforces current report/activity grants", async () => {
    const owner = await t.org("report-empty");
    const report = CrmOperationalReportSchema.parse(
      (await t.api.get("/crm/reports/operational").set(owner.auth).query(range).expect(200)).body
    );
    expect(report.totals).toMatchObject({ created: 0, currentOpen: 0, winRate: null });
    expect(report.currencies).toEqual([]);
    await t.api
      .get("/crm/reports/operational")
      .set(owner.auth)
      .query({ ...range, to: range.from })
      .expect(400);
    await t.api
      .get("/crm/reports/operational")
      .set(owner.auth)
      .query({ ...range, pipelineId: "missing" })
      .expect(404);
    const member = await t.db.client.membership.findUniqueOrThrow({
      where: { id: owner.membershipId },
    });
    await t.module
      .get<RolePermissionGrantRepositoryPort>(ROLE_PERMISSION_GRANT_REPOSITORY_TOKEN)
      .replaceAll(owner.tenantId, member.roleId, [
        { key: "crm.deals.read", effect: "ALLOW" },
        { key: "crm.reports.read", effect: "ALLOW" },
      ]);
    await t.api.get("/crm/reports/operational").set(owner.auth).query(range).expect(403);
  });
});
