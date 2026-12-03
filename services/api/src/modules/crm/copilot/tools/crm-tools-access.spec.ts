import { describe, expect, it } from "vitest";
import { mock } from "vitest-mock-extended";
import type { TransactionalIdempotencyPort } from "@corely/kernel";
import { AuthorizeToolService } from "../../../ai-copilot/application/services/authorize-tool.service";
import { GetEffectivePermissionsUseCase } from "../../../identity/public";
import { TenantEntitlementService } from "../../../platform/public";
import { GetDealSummaryTool } from "./get-deal-summary.tool";
import { RecommendNextStepTool } from "./recommend-next-step.tool";
import { CreateEmailDraftTool } from "./create-email-draft.tool";
import type { GetDealByIdUseCase } from "../../application/use-cases/get-deal-by-id/get-deal-by-id.usecase";
import type { GetTimelineUseCase } from "../../application/use-cases/get-timeline/get-timeline.usecase";
import type { CreateActivityUseCase } from "../../application/use-cases/create-activity/create-activity.usecase";

describe("CRM tool permission declarations", () => {
  it("uses explicit grants and rechecks app disablement and permission revocation", async () => {
    const permissions = mock<GetEffectivePermissionsUseCase>();
    const entitlements = mock<TenantEntitlementService>();
    entitlements.isAppEnabled.mockResolvedValue(true);
    const tools = [
      new GetDealSummaryTool(mock<GetDealByIdUseCase>(), mock<GetTimelineUseCase>()),
      new RecommendNextStepTool(mock<GetDealByIdUseCase>(), mock<GetTimelineUseCase>()),
      new CreateEmailDraftTool(mock<CreateActivityUseCase>(), mock<TransactionalIdempotencyPort>()),
    ];
    const authorizer = new AuthorizeToolService(permissions, entitlements);
    const ctx = { tenantId: "tenant", workspaceId: "workspace", userId: "user" };
    permissions.execute.mockResolvedValue({
      permissions: {
        allowAll: false,
        allowed: ["crm.deals.read", "crm.activities.read"],
        denied: [],
      },
    } as Awaited<ReturnType<GetEffectivePermissionsUseCase["execute"]>>);
    expect((await authorizer.filterAllowed(tools, ctx)).map((tool) => tool.name)).toEqual([
      "crm_get_deal_summary",
      "crm_recommend_next_step",
    ]);
    permissions.execute.mockResolvedValue({
      permissions: { allowAll: false, allowed: [], denied: [] },
    } as Awaited<ReturnType<GetEffectivePermissionsUseCase["execute"]>>);
    await expect(authorizer.assert(tools[0], ctx)).rejects.toThrow("Tool access denied");
    permissions.execute.mockResolvedValue({
      permissions: {
        allowAll: false,
        allowed: [
          "crm.deals.read",
          "crm.activities.read",
          "crm.activities.manage",
          "party.customers.read",
        ],
        denied: [],
      },
    } as Awaited<ReturnType<GetEffectivePermissionsUseCase["execute"]>>);
    expect(await authorizer.filterAllowed(tools, ctx)).toHaveLength(3);
    entitlements.isAppEnabled.mockResolvedValue(false);
    expect(await authorizer.filterAllowed(tools, ctx)).toEqual([]);
    await expect(authorizer.assert(tools[2], ctx)).rejects.toThrow("Tool access denied");
  });
});
