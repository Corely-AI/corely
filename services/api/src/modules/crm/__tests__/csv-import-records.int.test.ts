import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { DEFAULT_PIPELINE_STAGES, type CrmImportMapping } from "@corely/contracts";
import { ValidationError } from "@corely/kernel";
import { PartyCompanyService } from "../../party/public";
import { DealPipelineService } from "../application/deal-pipeline.service";
import {
  CRM_IMPORT_SALES_RECORDS,
  type CrmImportSalesRecords,
} from "../application/ports/crm-import-sales-records.port";
import { CustomizationService } from "../../customization/public";
import {
  CUSTOM_FIELDS_READ_PORT,
  CUSTOM_FIELDS_WRITE_PORT,
  type CustomFieldsReadPort,
  type CustomFieldsWritePort,
} from "../../platform-custom-attributes";
import { createImportTestContext, type ImportTestContext } from "./crm-import-test-context";
vi.setConfig({ hookTimeout: 120_000, testTimeout: 120_000 });
const base = {
  customFields: {},
  match: "NONE",
  duplicates: "CREATE",
  decimalFormat: "DOT",
  dateFormat: "ISO",
} as const;
describe("CSV owner commands and rollback (PostgreSQL)", () => {
  let t: ImportTestContext;
  beforeAll(async () => {
    t = await createImportTestContext();
  });
  afterAll(async () => {
    await t?.close();
  });
  it("creates and updates Deals and imported Leads using explicit formats and shared owner commands", async () => {
    const owner = await t.org("csv-sales");
    const company = (
      await t.api
        .post("/crm/identities")
        .set(owner.auth)
        .send({ displayName: "Harbor", kind: "ORGANIZATION" })
        .expect(201)
    ).body;
    const stages = DEFAULT_PIPELINE_STAGES.filter((stage) => !stage.isClosedStage);
    const dealJob = await t.upload(
      owner.auth,
      `Title;Party;Amount;Currency;Stage;Close;Chance\nRetainer;${company.id};1.234,56;EUR;${stages[0].id};03/04/2026;40`,
      "DEALS",
      "deal-source"
    );
    await t.preview(owner, dealJob.id, {
      ...base,
      decimalFormat: "COMMA",
      dateFormat: "DMY",
      fields: {
        title: 0,
        partyId: 1,
        amount: 2,
        currency: 3,
        stageId: 4,
        expectedCloseDate: 5,
        probability: 6,
      },
    });
    expect((await t.apply(owner, dealJob.id)).status).toBe("COMPLETED");
    const deal = await t.db.client.deal.findFirstOrThrow({ where: { tenantId: owner.tenantId } });
    expect(deal).toMatchObject({
      title: "Retainer",
      partyId: company.id,
      currency: "EUR",
      amountCents: 123456,
      probability: 40,
      stageId: stages[0].id,
    });
    expect(deal.expectedCloseDate?.toISOString().slice(0, 10)).toBe("2026-04-03");
    const change = await t.upload(
      owner.auth,
      `ID,Notes,Stage\n${deal.id},Updated by import,${stages[1].id}`,
      "DEALS",
      "deal-change"
    );
    await t.preview(owner, change.id, {
      ...base,
      match: "ID",
      duplicates: "UPDATE",
      fields: { recordId: 0, notes: 1, stageId: 2 },
    });
    expect((await t.apply(owner, change.id)).counts.updated).toBe(1);
    expect(await t.db.client.deal.findUnique({ where: { id: deal.id } })).toMatchObject({
      notes: "Updated by import",
      stageId: stages[1].id,
    });
    expect(
      await t.db.client.dealStageTransition.count({
        where: { tenantId: owner.tenantId, dealId: deal.id },
      })
    ).toBe(1);
    const bounded = await t.upload(
      owner.auth,
      "Title,Party,Amount\nMaximum," +
        company.id +
        ",21474836.47\nOversized," +
        company.id +
        ",21474836.48",
      "DEALS",
      "amount-boundary"
    );
    expect(
      (await t.preview(owner, bounded.id, { ...base, fields: { title: 0, partyId: 1, amount: 2 } }))
        .counts.errors
    ).toBe(1);
    expect(await t.apply(owner, bounded.id)).toMatchObject({
      status: "PARTIAL",
      counts: { created: 1, errors: 1 },
    });
    expect(
      await t.db.client.deal.findFirstOrThrow({
        where: { tenantId: owner.tenantId, title: "Maximum" },
      })
    ).toMatchObject({ amountCents: 2_147_483_647 });
    const leadJob = await t.upload(
      owner.auth,
      "First,Email,Company\nAnna,anna@example.test,Harbor",
      "LEADS",
      "lead-source"
    );
    await t.preview(owner, leadJob.id, {
      ...base,
      fields: { firstName: 0, email: 1, companyName: 2 },
    });
    expect((await t.apply(owner, leadJob.id)).status).toBe("COMPLETED");
    const lead = await t.db.client.lead.findFirstOrThrow({ where: { tenantId: owner.tenantId } });
    expect(lead).toMatchObject({
      firstName: "Anna",
      source: "IMPORT",
      status: "NEW",
      ownerUserId: owner.userId,
    });
    expect(await t.db.client.party.count({ where: { tenantId: owner.tenantId } })).toBe(1);
    const leadChange = await t.upload(
      owner.auth,
      `ID,First,Notes\n${lead.id},Anne,Confirmed spelling`,
      "LEADS",
      "lead-change"
    );
    await t.preview(owner, leadChange.id, {
      ...base,
      match: "ID",
      duplicates: "UPDATE",
      fields: { recordId: 0, firstName: 1, notes: 2 },
    });
    expect((await t.apply(owner, leadChange.id)).counts.updated).toBe(1);
    expect(await t.db.client.lead.findUnique({ where: { id: lead.id } })).toMatchObject({
      firstName: "Anne",
      notes: "Confirmed spelling",
      source: "IMPORT",
      status: "NEW",
    });
  });
  it("imports named-pipeline Deals, retains their pipeline on updates and rolls a failed transition back with its other edits", async () => {
    const owner = await t.org("csv-named-pipeline");
    const company = (
      await t.api
        .post("/crm/identities")
        .set(owner.auth)
        .send({ displayName: "Named buyer", kind: "ORGANIZATION" })
        .expect(201)
    ).body as { id: string };
    const pipeline = (
      await t.api
        .post("/crm/pipelines")
        .set(owner.auth)
        .send({
          name: "Wholesale",
          stages: [
            { id: "discovery", name: "Discovery" },
            { id: "review", name: "Review" },
          ],
          idempotencyKey: "wholesale",
        })
        .expect(201)
    ).body as { id: string };
    const source = await t.upload(
      owner.auth,
      "Title,Party,Pipeline,Stage\nSupply," + company.id + "," + pipeline.id + ",discovery",
      "DEALS",
      "named-source"
    );
    const ready = await t.preview(owner, source.id, {
      ...base,
      fields: { title: 0, partyId: 1, pipelineId: 2, stageId: 3 },
    });
    expect(ready.counts.errors).toBe(0);
    expect((await t.apply(owner, source.id)).status).toBe("COMPLETED");
    const deal = await t.db.client.deal.findFirstOrThrow({ where: { tenantId: owner.tenantId } });
    expect(deal).toMatchObject({ pipelineId: pipeline.id, stageId: "discovery", version: 0 });
    const update = await t.upload(
      owner.auth,
      "ID,Stage\n" + deal.id + ",review",
      "DEALS",
      "named-update"
    );
    await t.preview(owner, update.id, {
      ...base,
      match: "ID",
      duplicates: "UPDATE",
      fields: { recordId: 0, stageId: 1 },
    });
    expect((await t.apply(owner, update.id)).counts.updated).toBe(1);
    const before = await t.db.client.deal.findUniqueOrThrow({ where: { id: deal.id } });
    expect(before).toMatchObject({ pipelineId: pipeline.id, stageId: "review", version: 1 });
    const failing = await t.upload(
      owner.auth,
      "ID,Notes,Stage\n" + deal.id + ",Must roll back,discovery",
      "DEALS",
      "named-rollback"
    );
    await t.preview(owner, failing.id, {
      ...base,
      match: "ID",
      duplicates: "UPDATE",
      fields: { recordId: 0, notes: 1, stageId: 2 },
    });
    const service = t.module.get(DealPipelineService),
      original = service.persistTransition.bind(service);
    const failure = vi
      .spyOn(service, "persistTransition")
      .mockImplementationOnce(async (...args) => {
        await original(...args);
        throw new ValidationError("Synthetic named transition failure");
      });
    try {
      expect((await t.apply(owner, failing.id)).counts.errors).toBe(1);
    } finally {
      failure.mockRestore();
    }
    expect(await t.db.client.deal.findUniqueOrThrow({ where: { id: deal.id } })).toEqual(before);
    expect(
      await t.db.client.dealStageTransition.count({
        where: { tenantId: owner.tenantId, dealId: deal.id },
      })
    ).toBe(1);
    const wrong = await t.upload(
      owner.auth,
      "ID,Pipeline,Stage\n" + deal.id + ",default,lead",
      "DEALS",
      "wrong-pipeline"
    );
    expect(
      (
        await t.preview(owner, wrong.id, {
          ...base,
          match: "ID",
          duplicates: "UPDATE",
          fields: { recordId: 0, pipelineId: 1, stageId: 2 },
        })
      ).counts.errors
    ).toBe(1);
  });
  it("serializes an import before a competing board move without reversing pipeline and record locks", async () => {
    const owner = await t.org("csv-board-order");
    const company = (
      await t.api
        .post("/crm/identities")
        .set(owner.auth)
        .send({ displayName: "Buyer", kind: "ORGANIZATION" })
        .expect(201)
    ).body as { id: string };
    const deal = (
      await t.api
        .post("/crm/deals")
        .set(owner.auth)
        .send({ title: "Serialized deal", partyId: company.id })
        .expect(201)
    ).body as { id: string; stageId: string; version: number };
    const job = await t.upload(
      owner.auth,
      "ID,Notes\n" + deal.id + ",Imported note",
      "DEALS",
      "serialized"
    );
    await t.preview(owner, job.id, {
      ...base,
      match: "ID",
      duplicates: "UPDATE",
      fields: { recordId: 0, notes: 1 },
    });
    let entered: () => void = () => {},
      release: () => void = () => {};
    const reached = new Promise<void>((resolve) => {
        entered = resolve;
      }),
      gate = new Promise<void>((resolve) => {
        release = resolve;
      });
    const sales = t.module.get<CrmImportSalesRecords>(CRM_IMPORT_SALES_RECORDS),
      original = sales.lock.bind(sales);
    const paused = vi.spyOn(sales, "lock").mockImplementationOnce(async (...args) => {
      entered();
      await gate;
      await original(...args);
    });
    const importing = t.apply(owner, job.id);
    let competing: Promise<{ status: number }> | undefined;
    try {
      await reached;
      competing = t.api
        .post("/crm/deals/" + deal.id + "/reorder")
        .set(owner.auth)
        .send({
          stageId: "qualified",
          beforeDealId: null,
          expectedVersion: deal.version,
          idempotencyKey: "competing-board",
        })
        .then((response) => ({ status: response.status }));
      await expect
        .poll(async () => {
          const rows = await t.db.client.$queryRaw<
            { waiting: number }[]
          >`SELECT count(*)::int AS waiting FROM pg_locks WHERE locktype='advisory' AND NOT granted AND database=(SELECT oid FROM pg_database WHERE datname=current_database())`;
          return rows[0].waiting;
        })
        .toBeGreaterThan(0);
      release();
      expect((await importing).counts.updated).toBe(1);
      expect((await competing).status).toBe(409);
      expect(await t.db.client.deal.findUniqueOrThrow({ where: { id: deal.id } })).toMatchObject({
        stageId: deal.stageId,
        notes: "Imported note",
        version: deal.version + 1,
      });
    } finally {
      release();
      paused.mockRestore();
      await importing.catch(() => {});
      await competing?.catch(() => {});
    }
  });
  it("reports missing or foreign pipelines as row errors without revealing their names", async () => {
    const owner = await t.org("csv-pipeline-owner"),
      foreign = await t.org("csv-pipeline-foreign");
    const company = (
      await t.api
        .post("/crm/identities")
        .set(owner.auth)
        .send({ displayName: "Buyer", kind: "ORGANIZATION" })
        .expect(201)
    ).body as { id: string };
    const pipeline = (
      await t.api
        .post("/crm/pipelines")
        .set(foreign.auth)
        .send({
          name: "Private foreign label",
          stages: [{ id: "start", name: "Start" }],
          idempotencyKey: "private-pipeline",
        })
        .expect(201)
    ).body as { id: string };
    for (const id of ["missing-pipeline", pipeline.id]) {
      const job = await t.upload(
        owner.auth,
        "Title,Party,Pipeline\nRequest," + company.id + "," + id,
        "DEALS",
        id
      );
      expect(
        await t.preview(owner, job.id, { ...base, fields: { title: 0, partyId: 1, pipelineId: 2 } })
      ).toMatchObject({ status: "READY", counts: { errors: 1 } });
      const rows = (
        await t.api
          .get("/crm/imports/" + job.id + "/rows")
          .set(owner.auth)
          .expect(200)
      ).body as { items: { action: string }[] };
      expect(rows.items[0].action).toBe("ERROR");
      expect(JSON.stringify(rows)).not.toContain("Private foreign label");
    }
    expect(await t.db.client.deal.count({ where: { tenantId: owner.tenantId } })).toBe(0);
  });
  it("rolls a created person, company link, custom storage and events back together and escapes the error CSV", async () => {
    const owner = await t.org("csv-rollback");
    const company = (
      await t.api
        .post("/crm/identities")
        .set(owner.auth)
        .send({ displayName: "Harbor", kind: "ORGANIZATION" })
        .expect(201)
    ).body;
    const job = await t.upload(
      owner.auth,
      `Name,Email,Company\n=SUM(A1),buyer@example.test,${company.id}`
    );
    await t.preview(owner, job.id, { ...base, fields: { displayName: 0, email: 1, companyId: 2 } });
    const service = t.module.get(PartyCompanyService),
      original = service.set.bind(service);
    const failure = vi.spyOn(service, "set").mockImplementationOnce(async (...args) => {
      await original(...args);
      throw new ValidationError("Synthetic relationship failure");
    });
    try {
      expect((await t.apply(owner, job.id)).status).toBe("PARTIAL");
    } finally {
      failure.mockRestore();
    }
    expect(await t.db.client.party.count({ where: { tenantId: owner.tenantId } })).toBe(1);
    expect(await t.db.client.partyRelationship.count({ where: { tenantId: owner.tenantId } })).toBe(
      0
    );
    expect(
      await t.db.client.auditLog.count({
        where: { tenantId: owner.tenantId, action: "party.company.changed" },
      })
    ).toBe(0);
    expect(
      await t.db.client.outboxEvent.count({
        where: { tenantId: owner.tenantId, eventType: "party.company.changed" },
      })
    ).toBe(0);
    const report = await t.api
      .get("/crm/imports/" + job.id + "/errors")
      .set(owner.auth)
      .expect(200);
    expect(report.text).toContain('"\'=SUM(A1)"');
    expect(report.text).toContain("Synthetic relationship failure");
  });
  it("revalidates custom values after preview and preserves unmapped values instead of overwriting concurrent changes", async () => {
    const owner = await t.org("csv-custom");
    const custom = t.module.get(CustomizationService);
    const a = await custom.createCustomField(owner.tenantId, owner.userId, {
      tenantId: owner.tenantId,
      entityType: "party",
      key: "interest",
      label: "Interest",
      type: "TEXT",
      required: false,
      isIndexed: false,
    });
    const b = await custom.createCustomField(owner.tenantId, owner.userId, {
      tenantId: owner.tenantId,
      entityType: "party",
      key: "region",
      label: "Region",
      type: "TEXT",
      required: false,
      isIndexed: false,
    });
    const person = (
      await t.api
        .post("/crm/identities")
        .set(owner.auth)
        .send({
          displayName: "Existing",
          notes: "Original",
          customFieldValues: { [a.id]: "old A", [b.id]: "old B" },
        })
        .expect(201)
    ).body;
    const job = await t.upload(owner.auth, `ID,Notes,Interest\n${person.id},Changed,new A`);
    const mapping: CrmImportMapping = {
      ...base,
      match: "ID",
      duplicates: "UPDATE",
      fields: { recordId: 0, notes: 1 },
      customFields: { [a.id]: 2 },
    };
    await t.preview(owner, job.id, mapping);
    await t.module
      .get<CustomFieldsWritePort>(CUSTOM_FIELDS_WRITE_PORT)
      .setEntityValues(owner.tenantId, "party", person.id, { [a.id]: "old A", [b.id]: "new B" });
    expect((await t.apply(owner, job.id)).status).toBe("PARTIAL");
    expect(await t.db.client.party.findUnique({ where: { id: person.id } })).toMatchObject({
      notes: "Original",
    });
    expect(
      await t.module
        .get<CustomFieldsReadPort>(CUSTOM_FIELDS_READ_PORT)
        .getEntityValues(owner.tenantId, "party", person.id)
    ).toEqual({ [a.id]: "old A", [b.id]: "new B" });
    const retry = await t.upload(
      owner.auth,
      `ID,Notes,Interest\n${person.id},Changed,new A`,
      "PEOPLE",
      "retry"
    );
    await t.preview(owner, retry.id, mapping);
    expect((await t.apply(owner, retry.id)).status).toBe("COMPLETED");
    expect(
      await t.module
        .get<CustomFieldsReadPort>(CUSTOM_FIELDS_READ_PORT)
        .getEntityValues(owner.tenantId, "party", person.id)
    ).toEqual({ [a.id]: "new A", [b.id]: "new B" });
  });
});
