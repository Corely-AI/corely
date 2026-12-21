import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { CrmSearchResultSchema } from "@corely/contracts";
import { CrmNavigationService } from "../application/services/crm-navigation.service";
import {
  ROLE_PERMISSION_GRANT_REPOSITORY_TOKEN,
  type RolePermissionGrantRepositoryPort,
} from "../../identity/application/ports/role-permission-grant-repository.port";
import { createImportTestContext, type ImportTestContext } from "./crm-import-test-context";
vi.setConfig({ hookTimeout: 120_000, testTimeout: 120_000 });
describe("CRM authorized owner search (PostgreSQL)", () => {
  let t: ImportTestContext;
  beforeAll(async () => {
    t = await createImportTestContext();
  });
  afterAll(async () => {
    await t?.close();
  });
  async function identity(auth: Record<string, string>, displayName: string, kind = "INDIVIDUAL") {
    return (await t.api.post("/crm/identities").set(auth).send({ displayName, kind }).expect(201))
      .body as { id: string };
  }
  async function search(auth: Record<string, string>, q: string, type?: string, limit = 20) {
    return CrmSearchResultSchema.parse(
      (
        await t.api
          .get("/crm/search")
          .set(auth)
          .query({ q, ...(type ? { type } : {}), limit })
          .expect(200)
      ).body
    );
  }
  async function grants(owner: Awaited<ReturnType<ImportTestContext["org"]>>, keys: string[]) {
    const membership = await t.db.client.membership.findUniqueOrThrow({
      where: { id: owner.membershipId },
    });
    await t.module
      .get<RolePermissionGrantRepositoryPort>(ROLE_PERMISSION_GRANT_REPOSITORY_TOKEN)
      .replaceAll(
        owner.tenantId,
        membership.roleId,
        keys.map((key) => ({ key, effect: "ALLOW" }))
      );
  }
  it("distinguishes repeat inquiries by title while retaining name search", async () => {
    const owner = await t.org("crm-search-titles");
    for (const title of ["Summer training", "Winter training"]) {
      await t.api
        .post("/crm/leads")
        .set(owner.auth)
        .send({ title, firstName: "Mira", lastName: "Chen" })
        .expect(201);
    }
    expect((await search(owner.auth, "Summer", "LEADS")).items.map((row) => row.title)).toEqual([
      "Summer training",
    ]);
    expect(
      (await search(owner.auth, "Mira Chen", "LEADS")).items.map((row) => row.title).sort()
    ).toEqual(["Summer training", "Winter training"]);
  });
  it("ranks exact and prefix names across owners and matches approved contact fields", async () => {
    const owner = await t.org("crm-search-rank");
    const person = await identity(owner.auth, "Harbor");
    const company = await identity(owner.auth, "Team Harbor", "ORGANIZATION");
    await t.api
      .post("/crm/deals")
      .set(owner.auth)
      .send({ title: "Harbor expansion", partyId: company.id })
      .expect(201);
    await t.api
      .post("/crm/leads")
      .set(owner.auth)
      .send({ companyName: "Elsewhere", email: "harbor@example.test" })
      .expect(201);
    const results = await search(owner.auth, "Harbor");
    expect(results.items.slice(0, 3).map((row) => row.title)).toEqual([
      "Harbor",
      "Harbor expansion",
      "Team Harbor",
    ]);
    expect(results.items[0].target).toEqual({ type: "PEOPLE", id: person.id });
    expect(results.items.find((row) => row.target.type === "LEADS")?.context).toBe(
      "harbor@example.test"
    );
    expect((await search(owner.auth, "Harbor", "DEALS")).items.map((row) => row.title)).toEqual([
      "Harbor expansion",
    ]);
  });
  it("treats SQL wildcard characters literally and selects old exact matches before a bounded prefix set", async () => {
    const owner = await t.org("crm-search-pattern");
    for (let index = 0; index < 35; index++)
      await identity(owner.auth, "Aa noisy " + index, "ORGANIZATION");
    const literal = await identity(owner.auth, "Zz literal %_ company", "ORGANIZATION");
    expect((await search(owner.auth, "%_", "COMPANIES")).items.map((row) => row.target)).toEqual([
      { type: "COMPANIES", id: literal.id },
    ]);
    const exact = await identity(owner.auth, "Exact", "ORGANIZATION");
    for (let index = 0; index < 30; index++)
      await identity(owner.auth, "Exact prefix " + index, "ORGANIZATION");
    const matches = await search(owner.auth, "Exact", "COMPANIES", 5);
    expect(matches.items[0].target).toEqual({ type: "COMPANIES", id: exact.id });
    expect(matches.items).toHaveLength(5);
    expect(matches.hasMore).toBe(true);
  });
  it("returns only authorized note subjects and never indexes provider payloads, note bodies or Party financial fields", async () => {
    const owner = await t.org("crm-search-notes");
    const person = await identity(owner.auth, "Note customer");
    const note = (
      await t.api
        .post("/crm/activities")
        .set(owner.auth)
        .send({ type: "NOTE", subject: "Harbor note", body: "HiddenBodyToken", partyId: person.id })
        .expect(201)
    ).body as { id: string };
    const deal = (
      await t.api
        .post("/crm/deals")
        .set(owner.auth)
        .send({ title: "Note deal", partyId: person.id })
        .expect(201)
    ).body as { id: string };
    await t.api
      .post("/crm/activities")
      .set(owner.auth)
      .send({ type: "NOTE", subject: "Harbor deal note", dealId: deal.id })
      .expect(201);
    await t.api
      .post("/crm/activities")
      .set(owner.auth)
      .send({
        type: "COMMUNICATION",
        channelKey: "email",
        direction: "INBOUND",
        communicationStatus: "LOGGED",
        subject: "ProviderSecretToken",
        body: "Harbor private provider body",
        partyId: person.id,
      })
      .expect(201);
    await t.db.client.party.update({
      where: { id: person.id },
      data: { vatId: "FinancialSecretToken", notes: "HiddenPartyNotes" },
    });
    expect((await search(owner.auth, "Harbor", "NOTES")).items).toHaveLength(2);
    for (const q of [
      "HiddenBodyToken",
      "ProviderSecretToken",
      "FinancialSecretToken",
      "HiddenPartyNotes",
    ]) {
      expect((await search(owner.auth, q)).items).toEqual([]);
    }
    await grants(owner, ["crm.deals.read"]);
    expect((await search(owner.auth, "Harbor", "NOTES")).items).toEqual([]);
    await grants(owner, ["crm.deals.read", "crm.activities.read"]);
    expect((await search(owner.auth, "Harbor", "NOTES")).items.map((row) => row.title)).toEqual([
      "Harbor deal note",
    ]);
    await t.api
      .get("/crm/notes/" + note.id)
      .set(owner.auth)
      .expect(403);
    await grants(owner, ["*"]);
    const detail = (
      await t.api
        .get("/crm/notes/" + note.id)
        .set(owner.auth)
        .expect(200)
    ).body as Record<string, unknown>;
    expect(detail).toMatchObject({ subject: "Harbor note", body: "HiddenBodyToken" });
    expect(detail).not.toHaveProperty("rawProviderPayload");
  });
  it("removes hydrated titles and pagination hints when access is revoked during a query", async () => {
    const owner = await t.org("crm-search-race");
    for (let index = 0; index < 3; index++) await identity(owner.auth, "Race buyer " + index);
    const original = CrmNavigationService.prototype.resolve;
    let revoked = false;
    const spy = vi
      .spyOn(CrmNavigationService.prototype, "resolve")
      .mockImplementation(async function (
        this: CrmNavigationService,
        ...args: Parameters<CrmNavigationService["resolve"]>
      ) {
        const row = await original.apply(this, args);
        if (args[1].tenantId === owner.tenantId && !revoked) {
          revoked = true;
          await grants(owner, ["crm.deals.read"]);
        }
        return row;
      });
    try {
      expect(await search(owner.auth, "Race", "PEOPLE", 1)).toEqual({ items: [], hasMore: false });
      expect(revoked).toBe(true);
    } finally {
      spy.mockRestore();
    }
  });
  it("rechecks current record access when opening a stale search result and excludes archived or merged identities", async () => {
    const owner = await t.org("crm-search-stale"),
      foreign = await t.org("crm-search-foreign");
    const person = await identity(owner.auth, "Scoped buyer");
    const target = { type: "PEOPLE", id: person.id };
    expect((await search(foreign.auth, "Scoped")).items).toEqual([]);
    await t.api.post("/crm/search/resolve").set(foreign.auth).send({ target }).expect(404);
    await grants(owner, ["crm.deals.read"]);
    expect((await search(owner.auth, "Scoped")).items).toEqual([]);
    await t.api.post("/crm/search/resolve").set(owner.auth).send({ target }).expect(403);
    await grants(owner, ["*"]);
    await t.db.client.party.update({ where: { id: person.id }, data: { archivedAt: new Date() } });
    expect((await search(owner.auth, "Scoped")).items).toEqual([]);
    await t.api.post("/crm/search/resolve").set(owner.auth).send({ target }).expect(404);
    await t.api
      .get("/crm/search")
      .set(owner.auth)
      .query({ q: "x", tenantId: foreign.tenantId })
      .expect(400);
    await t.api
      .post("/crm/search/resolve")
      .set(owner.auth)
      .send({ target, href: "https://example.test" })
      .expect(400);
  });
});
