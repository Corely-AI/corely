import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { CrmImportBatchSchema, type CrmImportMapping } from "@corely/contracts";
import { PartyImportService } from "../../party/public";
import { createImportTestContext, type ImportTestContext } from "./crm-import-test-context";
vi.setConfig({ hookTimeout: 120_000, testTimeout: 120_000 });
const mapping: CrmImportMapping = {
  fields: { displayName: 0, email: 1 },
  customFields: {},
  match: "EMAIL",
  duplicates: "SKIP",
  decimalFormat: "DOT",
  dateFormat: "ISO",
};
describe("CSV import preview and restart (PostgreSQL)", () => {
  let t: ImportTestContext;
  beforeAll(async () => {
    t = await createImportTestContext();
  });
  afterAll(async () => {
    await t?.close();
  });
  it("previews without writes, confirms explicit partial changes, skips matching/file duplicates and rejects stale previews", async () => {
    const owner = await t.org("csv-preview");
    const existing = await t.api
      .post("/crm/identities")
      .set(owner.auth)
      .send({ displayName: "Existing", email: "known@example.test" })
      .expect(201);
    const job = await t.upload(
      owner.auth,
      "Name,Email\nKnown,KNOWN@example.test\nNew,new@example.test\nRepeated,new@example.test\nBad,invalid"
    );
    const ready = await t.preview(owner, job.id, mapping);
    expect(ready.status).toBe("READY");
    expect(ready.counts).toMatchObject({
      total: 4,
      processed: 4,
      created: 1,
      skipped: 2,
      errors: 1,
    });
    expect(await t.db.client.party.count({ where: { tenantId: owner.tenantId } })).toBe(1);
    await t.api
      .post("/crm/imports/" + job.id + "/confirm")
      .set(owner.auth)
      .send({ previewToken: "0".repeat(64), confirmed: true, idempotencyKey: "wrong" })
      .expect(409);
    await t.api
      .post("/crm/imports/" + job.id + "/confirm")
      .set(owner.auth)
      .send({ previewToken: ready.previewToken, confirmed: false, idempotencyKey: "unconfirmed" })
      .expect(400);
    const completed = await t.apply(owner, job.id);
    expect(completed.status).toBe("PARTIAL");
    expect(completed.counts).toMatchObject({ created: 1, skipped: 2, errors: 1 });
    const created = await t.db.client.party.findFirstOrThrow({
      where: { tenantId: owner.tenantId, displayName: "New" },
      include: { roles: true },
    });
    expect(created.lifecycleStatus).toBe("LEAD");
    expect(created.roles.map((role) => role.role)).toEqual(["CONTACT"]);
    expect(await t.db.client.party.count({ where: { tenantId: owner.tenantId } })).toBe(2);
    expect(await t.db.client.party.findUnique({ where: { id: existing.body.id } })).toMatchObject({
      displayName: "Existing",
    });
    await t.drain(owner.tenantId, job.id);
    expect(
      await t.db.client.auditLog.count({
        where: { tenantId: owner.tenantId, action: "crm.import.row.applied" },
      })
    ).toBe(1);
    const report = await t.api
      .get("/crm/imports/" + job.id + "/errors")
      .set(owner.auth)
      .expect(200);
    expect(report.headers["cache-control"]).toContain("no-store");
    expect(report.text).toContain("invalid");
  });
  it("resumes a crashed batch from its durable cursor and never duplicates committed rows", async () => {
    const owner = await t.org("csv-restart");
    const csv =
      "Name,Email\n" +
      Array.from(
        { length: 28 },
        (_, index) => "Buyer " + index + ",buyer" + index + "@example.test"
      ).join("\n");
    const job = await t.upload(owner.auth, csv);
    await t.preview(owner, job.id, { ...mapping, match: "NONE", duplicates: "CREATE" });
    const ready = await t.job(owner.auth, job.id);
    await t.api
      .post("/crm/imports/" + job.id + "/confirm")
      .set(owner.auth)
      .send({ previewToken: ready.previewToken, confirmed: true, idempotencyKey: "start" })
      .expect(201);
    const events = await t.db.client.outboxEvent.findMany({
      where: { tenantId: owner.tenantId, eventType: "crm.import.batch" },
    });
    const batch = events
      .map((event) => CrmImportBatchSchema.parse(JSON.parse(event.payloadJson)))
      .find((event) => event.phase === "APPLY")!;
    const ownerService = t.module.get(PartyImportService),
      original = ownerService.apply.bind(ownerService);
    let attempts = 0;
    const failure = vi.spyOn(ownerService, "apply").mockImplementation(async (...args) => {
      if (attempts++ === 5) {
        throw new Error("Synthetic process interruption");
      }
      return original(...args);
    });
    try {
      await expect(t.runner.run(owner.tenantId, batch)).rejects.toThrow(
        "Synthetic process interruption"
      );
    } finally {
      failure.mockRestore();
    }
    expect((await t.job(owner.auth, job.id)).counts).toMatchObject({ processed: 5, created: 5 });
    expect(await t.db.client.party.count({ where: { tenantId: owner.tenantId } })).toBe(5);
    await t.runner.run(owner.tenantId, batch);
    await t.drain(owner.tenantId, job.id);
    const completed = await t.job(owner.auth, job.id);
    expect(completed.status).toBe("COMPLETED");
    expect(completed.counts).toMatchObject({ processed: 28, created: 28, errors: 0 });
    expect(await t.db.client.party.count({ where: { tenantId: owner.tenantId } })).toBe(28);
    expect(
      await t.db.client.auditLog.count({
        where: { tenantId: owner.tenantId, action: "crm.import.row.applied" },
      })
    ).toBe(28);
  });
  it("rejects malformed, oversized and cross-tenant inputs and cancels work before execution", async () => {
    const owner = await t.org("csv-inputs"),
      foreign = await t.org("csv-inputs-foreign");
    for (const value of ['Name\n"unclosed', "Name,NAME\na,b", "Name\na\0b"]) {
      await t.api
        .post("/crm/imports")
        .set(owner.auth)
        .send({
          destination: "PEOPLE",
          fileName: "source.csv",
          base64: Buffer.from(value).toString("base64"),
          idempotencyKey: "bad-" + value.length,
        })
        .expect(400);
    }
    await t.api
      .post("/crm/imports")
      .set(owner.auth)
      .send({
        destination: "PEOPLE",
        fileName: "large.csv",
        base64: Buffer.alloc(1024 * 1024 + 1).toString("base64"),
        idempotencyKey: "large",
      })
      .expect(400);
    const job = await t.upload(owner.auth, "Name,Email\nPrivate,private@example.test");
    await t.api
      .get("/crm/imports/" + job.id)
      .set(foreign.auth)
      .expect(404);
    await t.api
      .get("/crm/imports/" + job.id + "/rows")
      .set(foreign.auth)
      .expect(404);
    await t.preview(owner, job.id, mapping);
    await t.api
      .post("/crm/imports/" + job.id + "/cancel")
      .set(owner.auth)
      .send({ confirmed: true, idempotencyKey: "cancel" })
      .expect(201);
    await t.drain(owner.tenantId, job.id);
    expect((await t.job(owner.auth, job.id)).status).toBe("CANCELED");
    expect(await t.db.client.party.count({ where: { tenantId: owner.tenantId } })).toBe(0);
  });
});
