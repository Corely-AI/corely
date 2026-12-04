import { z } from "zod";
import { describe, expect, it } from "vitest";
import { mockDeep } from "vitest-mock-extended";
import type { GetEffectivePermissionsUseCase } from "../../../identity/public";
import type { TenantEntitlementService } from "../../../platform/public";
import { AuthorizeToolService } from "./authorize-tool.service";

describe("CRM tool authorization", () => {
  it("applies current app access and actor grants to both exposure and execution", async () => {
    const permissions = mockDeep<GetEffectivePermissionsUseCase>();
    const apps = mockDeep<TenantEntitlementService>();
    const service = new AuthorizeToolService(permissions, apps);
    const context = { tenantId: "tenant", workspaceId: "workspace", userId: "user" };
    const tool = {
      name: "test-crm-read",
      description: "Test CRM read",
      kind: "server" as const,
      appId: "crm",
      inputSchema: z.object({}),
      requiredPermissions: ["crm.deals.read"],
    };

    apps.isAppEnabled.mockResolvedValue(false);
    permissions.execute.mockResolvedValue({
      permissions: { allowAll: true, allowed: [], denied: [] },
    });
    expect(await service.filterAllowed([tool], context)).toEqual([]);
    await expect(service.assert(tool, context)).rejects.toThrow("Tool access denied");

    apps.isAppEnabled.mockResolvedValue(true);
    permissions.execute.mockResolvedValue({
      permissions: { allowAll: false, allowed: ["party.customers.read"], denied: [] },
    });
    expect(await service.filterAllowed([tool], context)).toEqual([]);
    await expect(service.assert(tool, context)).rejects.toThrow("Tool access denied");

    permissions.execute.mockResolvedValue({
      permissions: { allowAll: false, allowed: ["crm.deals.read"], denied: [] },
    });
    expect(await service.filterAllowed([tool], context)).toEqual([tool]);
    await expect(service.assert(tool, context)).resolves.toBeUndefined();
  });
});
