import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { CrmFieldSnapshotSchema, type CrmFieldTarget } from "@corely/contracts";
import { OUTBOX_PORT, type OutboxPort } from "@corely/kernel";
import { CustomizationService } from "../../customization/public";
import {
  ROLE_PERMISSION_GRANT_REPOSITORY_TOKEN,
  type RolePermissionGrantRepositoryPort,
} from "../../identity/application/ports/role-permission-grant-repository.port";
import {
  CUSTOM_FIELDS_READ_PORT,
  type CustomFieldsReadPort,
} from "../../platform-custom-attributes/application/ports/custom-attributes.ports";
import { createImportTestContext, type ImportTestContext } from "./crm-import-test-context";
vi.setConfig({ hookTimeout: 120_000, testTimeout: 120_000 });
describe("CRM typed custom fields (PostgreSQL)", () => {
  let t: ImportTestContext;
  beforeAll(async () => {
    t = await createImportTestContext();
  });
  afterAll(async () => {
    await t?.close();
  });
  const path = (target: CrmFieldTarget) => "/crm/custom-fields/" + target.type + "/" + target.id;
  async function person(auth: Record<string, string>) {
    const row = (
      await t.api
        .post("/crm/identities")
        .set(auth)
        .send({
          kind: "INDIVIDUAL",
          displayName: "Field buyer",
        })
        .expect(201)
    ).body as { id: string };
    return { type: "PEOPLE" as const, id: row.id };
  }
  async function snapshot(auth: Record<string, string>, target: CrmFieldTarget) {
    return CrmFieldSnapshotSchema.parse((await t.api.get(path(target)).set(auth).expect(200)).body);
  }
  async function define(
    tenantId: string,
    key: string,
    type: "TEXT" | "NUMBER" | "BOOLEAN" | "DATE" | "MONEY" | "SELECT" | "MULTI_SELECT" = "TEXT",
    entityType: "party" | "crm_lead" | "crm_deal" = "party"
  ) {
    return t.module.get(CustomizationService).createCustomField(tenantId, null, {
      tenantId,
      entityType,
      key,
      label: key,
      type,
      required: false,
      isIndexed: true,
      ...(type === "SELECT" || type === "MULTI_SELECT" ? { options: ["a", "b"] } : {}),
    });
  }
  async function grants(owner: Awaited<ReturnType<ImportTestContext["org"]>>, keys: string[]) {
    const member = await t.db.client.membership.findUniqueOrThrow({
      where: { id: owner.membershipId },
    });
    await t.module
      .get<RolePermissionGrantRepositoryPort>(ROLE_PERMISSION_GRANT_REPOSITORY_TOKEN)
      .replaceAll(
        owner.tenantId,
        member.roleId,
        keys.map((key) => ({ key, effect: "ALLOW" }))
      );
  }
  it("persists all supported typed values and refreshes the existing owner indexes", async () => {
    const owner = await t.org("crm-field-types"),
      target = await person(owner.auth);
    const kinds = ["TEXT", "NUMBER", "BOOLEAN", "DATE", "MONEY", "SELECT", "MULTI_SELECT"] as const;
    const definitions = [];
    for (const kind of kinds)
      definitions.push(await define(owner.tenantId, kind.toLowerCase(), kind));
    const raw = ["hello", 0, false, "2026-12-04", { amountCents: 0, currency: "EUR" }, "a", ["b"]];
    const values = Object.fromEntries(definitions.map((field, index) => [field.id, raw[index]]));
    const before = await snapshot(owner.auth, target);
    const updated = CrmFieldSnapshotSchema.parse(
      (
        await t.api
          .put(path(target))
          .set(owner.auth)
          .send({ values, expectedVersion: before.version, idempotencyKey: "save" })
          .expect(200)
      ).body
    );
    expect(updated.values).toMatchObject({
      [definitions[0].id]: "hello",
      [definitions[1].id]: 0,
      [definitions[2].id]: false,
      [definitions[3].id]: "2026-12-04T00:00:00.000Z",
      [definitions[4].id]: { amountCents: 0, currency: "EUR" },
    });
    const read = t.module.get<CustomFieldsReadPort>(CUSTOM_FIELDS_READ_PORT);
    expect(
      await read.resolveEntityIdsByCustomFieldFilters(owner.tenantId, "party", [
        { fieldId: definitions[1].id, operator: "eq", value: 0 },
      ])
    ).toContain(target.id);
    expect((await snapshot(owner.auth, target)).version).toBe(updated.version);
    expect(JSON.stringify(updated)).not.toContain(owner.tenantId);
  });
  it("separates Lead and Deal metadata and rejects stale versions while allowing exact retries", async () => {
    const owner = await t.org("crm-field-versions");
    const lead = (
      await t.api.post("/crm/leads").set(owner.auth).send({ companyName: "Fields" }).expect(201)
    ).body as { lead: { id: string } };
    const target = { type: "LEADS" as const, id: lead.lead.id };
    const field = await define(owner.tenantId, "segment", "TEXT", "crm_lead");
    await define(owner.tenantId, "probation", "TEXT", "crm_deal");
    const before = await snapshot(owner.auth, target);
    expect(before.definitions.map((item) => item.key)).toEqual(["segment"]);
    const input = {
      values: { [field.id]: "A" },
      expectedVersion: before.version,
      idempotencyKey: "save",
    };
    await t.api.put(path(target)).set(owner.auth).send(input).expect(200);
    await t.api.put(path(target)).set(owner.auth).send(input).expect(200);
    await t.api
      .put(path(target))
      .set(owner.auth)
      .send({ ...input, idempotencyKey: "stale" })
      .expect(409);
    const current = await snapshot(owner.auth, target);
    await t.module
      .get(CustomizationService)
      .updateCustomField(owner.tenantId, null, field.id, { label: "New segment" });
    await t.api
      .put(path(target))
      .set(owner.auth)
      .send({
        ...input,
        expectedVersion: current.version,
        idempotencyKey: "metadata-stale",
      })
      .expect(409);
    expect(
      await t.db.client.outboxEvent.count({
        where: { tenantId: owner.tenantId, eventType: "crm.fields.changed" },
      })
    ).toBe(1);
  });
  it("retains archived values when another field changes and excludes archived/unknown inputs", async () => {
    const owner = await t.org("crm-field-archive"),
      target = await person(owner.auth);
    const a = await define(owner.tenantId, "a"),
      b = await define(owner.tenantId, "b");
    let before = await snapshot(owner.auth, target);
    await t.api
      .put(path(target))
      .set(owner.auth)
      .send({
        values: { [a.id]: "keep archived", [b.id]: "old" },
        expectedVersion: before.version,
        idempotencyKey: "first",
      })
      .expect(200);
    await t.module.get(CustomizationService).deleteCustomField(owner.tenantId, null, a.id);
    before = await snapshot(owner.auth, target);
    expect(before.values).not.toHaveProperty(a.id);
    await t.api
      .put(path(target))
      .set(owner.auth)
      .send({
        values: { [a.id]: "reject" },
        expectedVersion: before.version,
        idempotencyKey: "unknown",
      })
      .expect(400);
    await t.api
      .put(path(target))
      .set(owner.auth)
      .send({
        values: { [b.id]: "new" },
        expectedVersion: before.version,
        idempotencyKey: "second",
      })
      .expect(200);
    const stored = await t.module
      .get<CustomFieldsReadPort>(CUSTOM_FIELDS_READ_PORT)
      .getEntityValues(owner.tenantId, "party", target.id);
    expect(stored).toMatchObject({ [a.id]: "keep archived", [b.id]: "new" });
  });
  it("serializes concurrent edits and rolls back values, indexes and facts on an outbox failure", async () => {
    const owner = await t.org("crm-field-rollback"),
      target = await person(owner.auth);
    const field = await define(owner.tenantId, "rollback");
    const before = await snapshot(owner.auth, target);
    const input = {
      values: { [field.id]: "A" },
      expectedVersion: before.version,
      idempotencyKey: "replay",
    };
    const failures = t.module.get<OutboxPort>(OUTBOX_PORT, { each: true }).map((port) => {
      const enqueue = port.enqueue.bind(port);
      return vi.spyOn(port, "enqueue").mockImplementation(async (event, tx) => {
        if (event.eventType === "crm.fields.changed")
          throw new Error("Synthetic field outbox outage");
        return enqueue(event, tx);
      });
    });
    try {
      await t.api.put(path(target)).set(owner.auth).send(input).expect(500);
    } finally {
      failures.forEach((spy) => spy.mockRestore());
    }
    expect((await snapshot(owner.auth, target)).version).toBe(before.version);
    expect(
      await t.module
        .get<CustomFieldsReadPort>(CUSTOM_FIELDS_READ_PORT)
        .resolveEntityIdsByCustomFieldFilters(owner.tenantId, "party", [
          { fieldId: field.id, operator: "eq", value: "A" },
        ])
    ).not.toContain(target.id);
    expect(
      await t.db.client.outboxEvent.count({
        where: { tenantId: owner.tenantId, eventType: "crm.fields.changed" },
      })
    ).toBe(0);
    await t.api.put(path(target)).set(owner.auth).send(input).expect(200);
    const current = await snapshot(owner.auth, target);
    const results = await Promise.all(
      ["B", "C"].map((value) =>
        t.api
          .put(path(target))
          .set(owner.auth)
          .send({
            values: { [field.id]: value },
            expectedVersion: current.version,
            idempotencyKey: value,
          })
      )
    );
    expect(results.map((response) => response.status).sort()).toEqual([200, 409]);
    expect(
      await t.db.client.outboxEvent.count({
        where: { tenantId: owner.tenantId, eventType: "crm.fields.changed" },
      })
    ).toBe(2);
  });
  it("requires record permissions and current scope for values and settings permissions for metadata", async () => {
    const owner = await t.org("crm-field-access"),
      foreign = await t.org("crm-field-foreign");
    const target = await person(owner.auth),
      field = await define(owner.tenantId, "segment");
    const before = await snapshot(owner.auth, target);
    const created = await t.api
      .post("/customization/custom-fields")
      .set(owner.auth)
      .send({
        tenantId: foreign.tenantId,
        entityType: "party",
        key: "via_http",
        label: "Via HTTP",
        type: "TEXT",
        required: false,
        isIndexed: false,
      })
      .expect(201);
    expect((created.body as { tenantId: string }).tenantId).toBe(owner.tenantId);
    await t.api
      .post("/customization/custom-fields")
      .set(owner.auth)
      .send({
        entityType: "party",
        key: "",
        label: "",
        type: "TEXT",
        required: false,
        isIndexed: false,
      })
      .expect(400);
    await t.api
      .get("/customization/custom-fields")
      .set(owner.auth)
      .query({ entityType: "party" })
      .expect(200);
    await t.api.get(path(target)).set(foreign.auth).expect(404);
    await grants(owner, ["crm.deals.read", "party.customers.read"]);
    await t.api.get(path(target)).set(owner.auth).expect(200);
    await t.api
      .put(path(target))
      .set(owner.auth)
      .send({
        values: { [field.id]: "denied" },
        expectedVersion: before.version,
        idempotencyKey: "denied",
      })
      .expect(403);
    await t.api
      .post("/customization/custom-fields")
      .set(owner.auth)
      .send({
        entityType: "party",
        key: "blocked",
        label: "Blocked",
        type: "TEXT",
        required: false,
        isIndexed: false,
      })
      .expect(403);
    await grants(owner, ["crm.deals.read"]);
    await t.api.get(path(target)).set(owner.auth).expect(403);
    await grants(owner, ["*"]);
    await t.db.client.party.update({ where: { id: target.id }, data: { archivedAt: new Date() } });
    await t.api.get(path(target)).set(owner.auth).expect(404);
  });
});
