import { randomUUID } from "node:crypto";
import { CreateLeadOutputSchema, LeadDtoSchema } from "@corely/contracts";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { SsoHttpSecurity } from "../../identity/adapters/http/sso-http-security";
import { SsoSessionService } from "../../identity/application/services/sso-session.service";
import {
  ROLE_PERMISSION_GRANT_REPOSITORY_TOKEN,
  type RolePermissionGrantRepositoryPort,
} from "../../identity/application/ports/role-permission-grant-repository.port";
import { createImportTestContext, type ImportTestContext } from "./crm-import-test-context";

vi.setConfig({ hookTimeout: 120_000, testTimeout: 120_000 });

/** One read route per CRM controller that opts into CLI sessions. */
const readRoutes = [
  "/crm/accounts",
  "/crm/activities",
  "/crm/channels",
  "/crm/deals",
  "/crm/deal-views",
  "/crm/exports",
  "/crm/favorites",
  "/crm/identities?kind=INDIVIDUAL",
  "/crm/leads",
  "/crm/pipelines",
  "/crm/reports/follow-up-rule",
  "/crm/sequences",
];

describe("CRM CLI session access (PostgreSQL)", () => {
  let t: ImportTestContext;
  beforeAll(async () => {
    t = await createImportTestContext();
  });
  afterAll(async () => {
    await t?.close();
  });

  it("accepts the CLI principal on CRM record routes only through the trusted ingress", async () => {
    const owner = await t.org("crm-cli-owner");
    const foreign = await t.org("crm-cli-foreign");
    const token = "D".repeat(43);
    const auth = {
      Authorization: `Bearer ${token}`,
      "X-Tenant-Id": owner.tenantId,
      "X-Workspace-Id": owner.workspaceId,
    };
    const sessions = t.module.get(SsoSessionService);
    const authenticate = vi.spyOn(sessions, "authenticateCli").mockResolvedValue(owner.userId);
    const security = t.module.get(SsoHttpSecurity);
    const origin = vi.spyOn(security, "origin");
    try {
      // Without the trusted ingress, the CLI token is never resolved.
      const direct = await t.api.get("/crm/deals").set(auth);
      expect([401, 404]).toContain(direct.status);
      expect(authenticate).not.toHaveBeenCalled();

      origin.mockReturnValue("https://app.example.test");
      for (const route of readRoutes) {
        const response = await t.api.get(route).set(auth);
        expect({ route, status: response.status }).toEqual({ route, status: 200 });
      }
      expect(authenticate).toHaveBeenCalledWith(token);
      expect(origin).toHaveBeenCalledWith(expect.anything(), true);

      // The CLI principal is limited to memberships the user actually holds.
      await t.api
        .get("/crm/deals")
        .set({ ...auth, "X-Tenant-Id": foreign.tenantId, "X-Workspace-Id": foreign.workspaceId })
        .expect(403);
      await t.api
        .get("/crm/deals")
        .set({ ...auth, "X-Workspace-Id": "" })
        .expect(400);
    } finally {
      origin.mockRestore();
      authenticate.mockRestore();
    }
  });

  it("edits a lead, links an existing company, changes status and records a note as a CLI user", async () => {
    const owner = await t.org("crm-cli-lead-owner");
    const foreign = await t.org("crm-cli-lead-foreign");
    const auth = {
      Authorization: `Bearer ${"E".repeat(43)}`,
      "X-Tenant-Id": owner.tenantId,
      "X-Workspace-Id": owner.workspaceId,
    };
    const authenticate = vi
      .spyOn(t.module.get(SsoSessionService), "authenticateCli")
      .mockResolvedValue(owner.userId);
    const origin = vi
      .spyOn(t.module.get(SsoHttpSecurity), "origin")
      .mockReturnValue("https://app.example.test");
    const createIdentity = async (
      org: typeof owner,
      kind: "INDIVIDUAL" | "ORGANIZATION",
      displayName: string
    ) => {
      const { body } = await t.api
        .post("/crm/identities")
        .set(org.auth)
        .send({ kind, displayName })
        .expect(201);
      return body.id as string;
    };

    try {
      const personId = await createIdentity(owner, "INDIVIDUAL", "Sample Contact");
      const companyId = await createIdentity(owner, "ORGANIZATION", "Sample Organization");
      const foreignCompanyId = await createIdentity(
        foreign,
        "ORGANIZATION",
        "Foreign Organization"
      );
      const created = await t.api
        .post("/crm/leads")
        .set(auth)
        .send({ personId, firstName: "Sample", phone: "+1 555 0100", title: "Initial inquiry" })
        .expect(201);
      const { lead } = CreateLeadOutputSchema.parse(created.body);
      const path = `/crm/leads/${lead.id}`;
      const patch = {
        fields: {
          title: "Revised inquiry",
          companyName: "Recorded Name",
          email: "sample@example.test",
        },
        idempotencyKey: randomUUID(),
        linkVersion: lead.linkVersion,
      };
      await t.api
        .patch(path)
        .set(auth)
        .send({ ...patch, fields: {} })
        .expect(400);
      await t.api
        .patch(path)
        .set(auth)
        .send({ ...patch, fields: { companyId } })
        .expect(400);
      await t.api
        .patch(path)
        .set(auth)
        .send({ ...patch, fields: { email: "invalid" } })
        .expect(400);
      await t.api.patch(path).set(foreign.auth).send(patch).expect(404);
      await t.api
        .patch(path)
        .set({ ...auth, "X-Tenant-Id": foreign.tenantId, "X-Workspace-Id": foreign.workspaceId })
        .send(patch)
        .expect(403);
      const update = await t.api.patch(path).set(auth).send(patch).expect(200);
      expect((await t.api.patch(path).set(auth).send(patch).expect(200)).body).toEqual(update.body);
      await t.api
        .patch(path)
        .set(auth)
        .send({ ...patch, idempotencyKey: randomUUID() })
        .expect(409);

      const link = { title: patch.fields.title, linkVersion: update.body.linkVersion };
      const postLinks = (companyId: string) =>
        t.api
          .post(`${path}/links`)
          .set(auth)
          .send({ ...link, companyId, idempotencyKey: randomUUID() });
      await postLinks(foreignCompanyId).expect(400);
      await postLinks(personId).expect(400);
      await postLinks(companyId).expect(201);
      await postLinks(companyId).expect(409);

      const afterLink = LeadDtoSchema.parse((await t.api.get(path).set(auth).expect(200)).body);
      const clearPhone = { fields: { phone: null }, linkVersion: afterLink.linkVersion };
      const concurrent = await Promise.all([
        t.api
          .patch(path)
          .set(auth)
          .send({ ...clearPhone, idempotencyKey: randomUUID() }),
        t.api
          .patch(path)
          .set(auth)
          .send({ ...clearPhone, idempotencyKey: randomUUID() }),
      ]);
      expect(concurrent.map(({ status }) => status).sort()).toEqual([200, 409]);
      await t.api
        .post(`${path}/status`)
        .set(auth)
        .send({ expectedStatus: "NEW", status: "QUALIFIED" })
        .expect(201);
      const note = {
        type: "NOTE",
        leadId: lead.id,
        subject: "Enrichment",
        body: "Verified by phone.",
      };
      await t.api.post("/crm/activities").set(auth).send(note).expect(201);
      expect(
        (await t.api.get(`/crm/timeline/lead/${lead.id}`).set(auth).expect(200)).body.items
      ).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            subject: note.subject,
            body: note.body,
            metadata: expect.objectContaining({ activityType: "NOTE" }),
          }),
        ])
      );

      const updated = LeadDtoSchema.parse((await t.api.get(path).set(auth).expect(200)).body);
      expect(updated).toMatchObject({
        ...patch.fields,
        firstName: "Sample",
        phone: null,
        companyId,
        personId,
        status: "QUALIFIED",
      });

      const membership = await t.db.client.membership.findUniqueOrThrow({
        where: { id: owner.membershipId },
      });
      const grants = t.module.get<RolePermissionGrantRepositoryPort>(
        ROLE_PERMISSION_GRANT_REPOSITORY_TOKEN
      );
      await grants.replaceAll(owner.tenantId, membership.roleId, [
        { key: "crm.deals.manage", effect: "ALLOW" },
      ]);
      const currentEdit = { linkVersion: updated.linkVersion, idempotencyKey: randomUUID() };
      const unlink = { ...currentEdit, title: updated.title, companyId: null };
      await t.api.post(`${path}/links`).set(auth).send(unlink).expect(403);
      await grants.replaceAll(owner.tenantId, membership.roleId, [
        { key: "crm.deals.read", effect: "ALLOW" },
        { key: "party.customers.read", effect: "ALLOW" },
      ]);
      await t.api
        .patch(path)
        .set(auth)
        .send({ fields: clearPhone.fields, ...currentEdit })
        .expect(403);
      await t.api.post(`${path}/links`).set(auth).send(unlink).expect(403);
      await t.api
        .post(`${path}/status`)
        .set(auth)
        .send({ expectedStatus: "QUALIFIED", status: "NEW" })
        .expect(403);
    } finally {
      origin.mockRestore();
      authenticate.mockRestore();
    }
  });
});
