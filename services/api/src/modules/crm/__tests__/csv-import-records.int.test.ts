import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { DEFAULT_PIPELINE_STAGES, type CrmImportMapping } from "@corely/contracts";
import { ValidationError } from "@corely/kernel";
import { PartyCompanyService } from "../../party/public";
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
