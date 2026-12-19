import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { SsoHttpSecurity } from "../../identity/adapters/http/sso-http-security";
import { SsoSessionService } from "../../identity/application/services/sso-session.service";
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
});
