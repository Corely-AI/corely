import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { DealTableStateSchema } from "@corely/contracts";
import { OUTBOX_PORT, type OutboxPort } from "@corely/kernel";
import { CrmExportService } from "../application/services/crm-export.service";
import { createExportTestContext, type ExportTestContext } from "./crm-export-test-context";
vi.setConfig({ hookTimeout: 120_000, testTimeout: 120_000 });
describe("CSV export queries, private files and safe retries (PostgreSQL)", () => {
  let t: ExportTestContext;
  beforeAll(async () => {
    t = await createExportTestContext();
  });
  afterAll(async () => {
    await t?.close();
  });
  it("exports only matching identities and approved fields, quotes CSV and neutralizes formulas", async () => {
    const owner = await t.org("export-identities");
    for (const displayName of ["=SUM(1,2)", 'Buyer "A", Ltd', "Other"]) {
      await t.api
        .post("/crm/identities")
        .set(owner.auth)
        .send({ kind: "INDIVIDUAL", displayName, email: "private@example.test" })
        .expect(201);
    }
    const query = {
      object: "PEOPLE",
      fields: ["displayName"],
      filter: { includeArchived: false },
    } as const;
    const job = await t.createExport(owner.auth, { ...query, fields: [...query.fields] });
    expect((await t.createExport(owner.auth, { ...query, fields: [...query.fields] })).id).toBe(
      job.id
    );
    await t.runExport(owner.tenantId, job.id);
    await t.runExport(owner.tenantId, job.id);
    expect(await t.getExport(owner.auth, job.id)).toMatchObject({
      status: "COMPLETED",
      rowCount: 3,
    });
    const file = await t.api
      .get("/crm/exports/" + job.id + "/download")
      .set(owner.auth)
      .expect(200);
    expect(file.text).toContain('"\'=SUM(1,2)"');
    expect(file.text).toContain('"Buyer ""A"", Ltd"');
    expect(file.text).not.toContain("private@example.test");
    expect(file.headers["cache-control"]).toBe("no-store");
    const record = (await t.exportsRepo.get(owner.tenantId, owner.workspaceId, job.id))!;
    await t.api
      .get("/documents/" + record.documentId)
      .set(owner.auth)
      .expect(404);
    expect(await t.db.client.document.count({ where: { tenantId: owner.tenantId } })).toBe(1);
    const filtered = await t.createExport(
      owner.auth,
      {
        object: "PEOPLE",
        fields: ["displayName"],
        filter: { q: "Buyer", includeArchived: false },
      },
      "filtered"
    );
    await t.runExport(owner.tenantId, filtered.id);
    expect((await t.getExport(owner.auth, filtered.id)).rowCount).toBe(1);
  });
  it("exports Lead status and Deal query filters, preserves zero and formats money in major units", async () => {
    const owner = await t.org("export-sales");
    await t.api
      .post("/crm/leads")
      .set(owner.auth)
      .send({ source: "MANUAL", companyName: "Lead" })
      .expect(201);
    const lead = await t.createExport(owner.auth, {
      object: "LEADS",
      fields: ["companyName"],
      filter: { status: "NEW" },
    });
    await t.runExport(owner.tenantId, lead.id);
    expect((await t.getExport(owner.auth, lead.id)).rowCount).toBe(1);
    const party = (
      await t.api
        .post("/crm/identities")
        .set(owner.auth)
        .send({ kind: "ORGANIZATION", displayName: "Buyer" })
        .expect(201)
    ).body;
    const deal = (
      await t.api
        .post("/crm/deals")
        .set(owner.auth)
        .send({
          title: "Zero retainer",
          partyId: party.id,
          amountCents: 0,
          currency: "EUR",
          probability: 0,
        })
        .expect(201)
    ).body;
    const job = await t.createExport(
      owner.auth,
      {
        object: "DEALS",
        fields: ["title", "amount", "probability"],
        source: { mode: "CURRENT", state: DealTableStateSchema.parse({ filters: { q: "Zero" } }) },
      },
      "deals"
    );
    await t.runExport(owner.tenantId, job.id);
    const file = await t.api
      .get("/crm/exports/" + job.id + "/download")
      .set(owner.auth)
      .expect(200);
    expect(file.text).toContain('"Zero retainer","0.00","0"');
    await t.db.client.deal.update({
      where: { id: deal.id },
      data: { title: "Changed", version: { increment: 1 } },
    });
    await t.api
      .get("/crm/exports/" + job.id + "/download")
      .set(owner.auth)
      .expect(409);
    expect((await t.getExport(owner.auth, job.id)).reason).toBe("RECORDS_CHANGED");
    await t.api
      .post("/crm/exports/" + job.id + "/resume")
      .set(owner.auth)
      .send({ idempotencyKey: "retry" })
      .expect(201);
    await t.runExport(owner.tenantId, job.id);
    expect(await t.getExport(owner.auth, job.id)).toMatchObject({
      status: "COMPLETED",
      rowCount: 0,
    });
  });
  it("keeps the active-lead filter across CSV pages and includes closed leads when requested", async () => {
    const owner = await t.org("export-lead-board");
    const activeCount = 101;
    await t.db.client.lead.createMany({
      data: [
        ...Array.from({ length: activeCount }, (_, index) => ({
          tenantId: owner.tenantId,
          companyName: "Active inquiry " + index,
          status: "NEW" as const,
          createdAt: new Date("2026-01-02T00:00:00Z"),
        })),
        {
          tenantId: owner.tenantId,
          companyName: "Disqualified inquiry",
          status: "DISQUALIFIED",
          createdAt: new Date("2026-01-01T00:00:00Z"),
        },
        {
          tenantId: owner.tenantId,
          companyName: "Converted inquiry",
          status: "CONVERTED",
          createdAt: new Date("2026-01-01T00:00:00Z"),
        },
      ],
    });

    for (const includeClosed of [false, true]) {
      const job = await t.createExport(
        owner.auth,
        { object: "LEADS", fields: ["companyName", "status"], filter: { includeClosed } },
        "lead-board-" + includeClosed
      );
      await t.runExport(owner.tenantId, job.id);
      expect(await t.getExport(owner.auth, job.id)).toMatchObject({
        status: "COMPLETED",
        rowCount: activeCount + (includeClosed ? 2 : 0),
      });
      const file = await t.api
        .get("/crm/exports/" + job.id + "/download")
        .set(owner.auth)
        .expect(200);
      expect(file.text.match(/Active inquiry /g)).toHaveLength(activeCount);
      for (const inquiry of ["Disqualified inquiry", "Converted inquiry"]) {
        expect(file.text.includes(inquiry)).toBe(includeClosed);
      }
    }
  });
  it("rebuilds identical bytes after a record revision invalidates an existing artifact", async () => {
    const owner = await t.org("export-identical");
    const person = (
      await t.api
        .post("/crm/identities")
        .set(owner.auth)
        .send({ displayName: "Buyer", kind: "INDIVIDUAL" })
        .expect(201)
    ).body;
    const job = await t.createExport(owner.auth, {
      object: "PEOPLE",
      fields: ["displayName"],
      filter: { includeArchived: false },
    });
    await t.runExport(owner.tenantId, job.id);
    await t.db.client.party.update({
      where: { id: person.id },
      data: { updatedAt: new Date(Date.now() + 1000) },
    });
    await t.api
      .get("/crm/exports/" + job.id + "/download")
      .set(owner.auth)
      .expect(409);
    await t.api
      .post("/crm/exports/" + job.id + "/resume")
      .set(owner.auth)
      .send({ idempotencyKey: "again" })
      .expect(201);
    await t.runExport(owner.tenantId, job.id);
    expect((await t.getExport(owner.auth, job.id)).status).toBe("COMPLETED");
    expect(
      (
        await t.api
          .get("/crm/exports/" + job.id + "/download")
          .set(owner.auth)
          .expect(200)
      ).text
    ).toContain('"Buyer"');
  });
  it("retries transient storage failures and blocks a corrupted artifact", async () => {
    const owner = await t.org("export-storage");
    const job = await t.createExport(owner.auth, {
      object: "LEADS",
      fields: ["recordId"],
      filter: {},
    });
    const failure = vi
      .spyOn(t.storage, "putObject")
      .mockRejectedValueOnce(new Error("Synthetic storage outage"));
    try {
      await expect(t.runExport(owner.tenantId, job.id)).rejects.toThrow("Synthetic storage outage");
    } finally {
      failure.mockRestore();
    }
    expect((await t.getExport(owner.auth, job.id)).status).toBe("QUEUED");
    await t.runExport(owner.tenantId, job.id);
    const entry = [...t.storage.objects.entries()].find(([key]) => key.includes(job.id));
    expect(entry).toBeDefined();
    entry![1].bytes = Buffer.from("Corrupted synthetic CSV");
    await t.api
      .get("/crm/exports/" + job.id + "/download")
      .set(owner.auth)
      .expect(404);
    expect((await t.getExport(owner.auth, job.id)).reason).toBe("FILE_UNAVAILABLE");
  });
  it("blocks byte overflow even when the row count is small", async () => {
    const owner = await t.org("export-bytes");
    await t.db.client.lead.create({
      data: {
        id: randomUUID(),
        tenantId: owner.tenantId,
        source: "MANUAL",
        status: "NEW",
        companyName: "A".repeat(2 * 1024 * 1024),
      },
    });
    const job = await t.createExport(owner.auth, {
      object: "LEADS",
      fields: ["companyName"],
      filter: {},
    });
    await t.runExport(owner.tenantId, job.id);
    expect(await t.getExport(owner.auth, job.id)).toMatchObject({
      status: "BLOCKED",
      reason: "LIMIT",
    });
    expect(await t.db.client.document.count({ where: { tenantId: owner.tenantId } })).toBe(0);
  });
  it("resolves saved views on the server and rejects removed or changed versions", async () => {
    const owner = await t.org("export-views"),
      id = randomUUID();
    const state = DealTableStateSchema.parse({ filters: { q: "Chosen" } });
    await t.api
      .post("/crm/deal-views")
      .set(owner.auth)
      .send({
        id,
        name: "Chosen deals",
        visibility: "PERSONAL",
        state,
        expectedVersion: 0,
        idempotencyKey: "view",
      })
      .expect(201);
    const job = await t.createExport(owner.auth, {
      object: "DEALS",
      fields: ["title"],
      source: { mode: "SAVED_VIEW", id, visibility: "PERSONAL", expectedVersion: 1 },
    });
    await t.api
      .post("/crm/deal-views")
      .set(owner.auth)
      .send({
        id,
        name: "Changed",
        visibility: "PERSONAL",
        state,
        expectedVersion: 1,
        idempotencyKey: "change",
      })
      .expect(201);
    await t.runExport(owner.tenantId, job.id);
    expect(await t.getExport(owner.auth, job.id)).toMatchObject({
      status: "BLOCKED",
      reason: "QUERY_CHANGED",
    });
    await t.api
      .post("/crm/exports")
      .set(owner.auth)
      .send({
        idempotencyKey: "missing",
        query: {
          object: "DEALS",
          fields: ["title"],
          source: {
            mode: "SAVED_VIEW",
            id: randomUUID(),
            visibility: "SHARED",
            expectedVersion: 1,
          },
        },
      })
      .expect(404);
  });
  it("rolls back completion on outbox failure, retries one artifact and cleans canceled and expired jobs", async () => {
    const owner = await t.org("export-retry");
    const job = await t.createExport(owner.auth, {
      object: "COMPANIES",
      fields: ["displayName"],
      filter: { includeArchived: false },
    });
    const failures = t.module.get<OutboxPort>(OUTBOX_PORT, { each: true }).map((outbox) => {
      const enqueue = outbox.enqueue.bind(outbox);
      return vi.spyOn(outbox, "enqueue").mockImplementation(async (event, tx) => {
        if (event.eventType === "crm.export.completed")
          throw new Error("Synthetic export outbox failure");
        await enqueue(event, tx);
      });
    });
    try {
      await expect(t.runExport(owner.tenantId, job.id)).rejects.toThrow(
        "Synthetic export outbox failure"
      );
    } finally {
      failures.forEach((failure) => failure.mockRestore());
    }
    expect((await t.getExport(owner.auth, job.id)).status).toBe("QUEUED");
    await t.runExport(owner.tenantId, job.id);
    expect((await t.getExport(owner.auth, job.id)).status).toBe("COMPLETED");
    expect(
      await t.db.client.document.count({ where: { tenantId: owner.tenantId, archivedAt: null } })
    ).toBe(1);
    await t.api
      .post("/crm/exports/" + job.id + "/cancel")
      .set(owner.auth)
      .send({ idempotencyKey: "cancel" })
      .expect(201);
    await t.api
      .get("/crm/exports/" + job.id + "/download")
      .set(owner.auth)
      .expect(409);
    await t.module.get(CrmExportService).cleanup(owner.tenantId, owner.workspaceId, job.id);
    expect([...t.storage.objects.keys()].filter((k) => k.includes(job.id))).toHaveLength(0);
    const second = await t.createExport(
      owner.auth,
      { object: "LEADS", fields: ["recordId"], filter: {} },
      "second"
    );
    await t.runExport(owner.tenantId, second.id);
    await t.expireExport(owner.tenantId, owner.workspaceId, second.id);
    expect(await t.getExport(owner.auth, second.id)).toMatchObject({
      status: "EXPIRED",
      query: null,
      canDownload: false,
    });
    await t.api
      .get("/crm/exports/" + second.id + "/download")
      .set(owner.auth)
      .expect(409);
    await t.module.get(CrmExportService).expire(owner.tenantId, owner.workspaceId, second.id);
    await t.module.get(CrmExportService).expire(owner.tenantId, owner.workspaceId, second.id);
    expect([...t.storage.objects.keys()].filter((k) => k.includes(second.id))).toHaveLength(0);
  });
});
