import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { SsoHttpSecurity } from "../../identity/adapters/http/sso-http-security";
import { SsoSessionService } from "../../identity/application/services/sso-session.service";
import {
  createImportTestContext,
  type ImportTestContext,
} from "../../crm/__tests__/crm-import-test-context";
import { CrmMailModule } from "../crm-mail.module";

vi.setConfig({ hookTimeout: 120_000, testTimeout: 120_000 });

describe("CRM mailbox CLI session access (PostgreSQL)", () => {
  let t: ImportTestContext;
  beforeAll(async () => {
    t = await createImportTestContext([CrmMailModule]);
  });
  afterAll(async () => {
    await t?.close();
  });

  it("accepts the CLI principal on mailbox routes only through the trusted ingress", async () => {
    const owner = await t.org("crm-mail-cli-owner");
    const token = "M".repeat(43);
    const auth = {
      Authorization: `Bearer ${token}`,
      "X-Tenant-Id": owner.tenantId,
      "X-Workspace-Id": owner.workspaceId,
    };
    const authenticate = vi
      .spyOn(t.module.get(SsoSessionService), "authenticateCli")
      .mockResolvedValue(owner.userId);
    const origin = vi.spyOn(t.module.get(SsoHttpSecurity), "origin");
    try {
      const direct = await t.api.get("/crm/mailboxes/accessible").set(auth);
      expect([401, 404]).toContain(direct.status);
      expect(authenticate).not.toHaveBeenCalled();

      origin.mockReturnValue("https://app.example.test");
      for (const route of ["/crm/mailboxes", "/crm/mailboxes/accessible"]) {
        const response = await t.api.get(route).set(auth);
        expect({ route, status: response.status }).toEqual({ route, status: 200 });
      }
      expect(authenticate).toHaveBeenCalledWith(token);
    } finally {
      origin.mockRestore();
      authenticate.mockRestore();
    }
  });
});
