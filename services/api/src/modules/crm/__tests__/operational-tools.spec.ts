import { describe, expect, it, vi } from "vitest";
import { mockDeep } from "vitest-mock-extended";
import { CrmOperationalTools, CrmFollowUpProposalSchema } from "@corely/contracts";
import { buildCrmOperationalTools } from "../copilot/tools/crm-operational.tools";
import { prepareOperationalContinuations } from "../../ai-copilot/application/policies/operational-approvals";
import { buildAiTools } from "../../ai-copilot/infrastructure/tools/tools.factory";
import type { CopilotUIMessage } from "../../ai-copilot/domain/types/ui-message";
const context = {
  tenantId: "tenant-a",
  workspaceId: "workspace-a",
  userId: "user-a",
  runId: "run-a",
  explicitWorkspace: true,
  toolCallId: "call-a",
};
const proposal = CrmFollowUpProposalSchema.parse({
  action: "createCrmFollowUp",
  proposalId: "00000000-0000-4000-8000-000000000001",
  dealId: "deal-a",
  title: "Reviewed title",
  subject: "Call tomorrow",
  dueAt: "2026-12-10T12:00:00.000Z",
  retrievedAt: "2026-12-04T10:00:00.000Z",
  expiresAt: "2026-12-04T10:10:00.000Z",
  proof: "a".repeat(64),
  sourceVersion: "b".repeat(64),
});
function fixture() {
  const reports = mockDeep<Parameters<typeof buildCrmOperationalTools>[0]>(),
    owner = mockDeep<Parameters<typeof buildCrmOperationalTools>[1]>();
  const enabled = vi.fn(async () => true),
    tools = buildCrmOperationalTools(reports, owner, enabled);
  owner.propose.mockResolvedValue(proposal);
  owner.apply.mockResolvedValue({
    activityId: "activity-a",
    dealId: "deal-a",
    subject: proposal.subject,
    dueAt: proposal.dueAt,
    path: "/crm/deals/deal-a",
  });
  return { reports, owner, enabled, tools };
}
function message(input: unknown, approved?: boolean, approvalId = "approval-a"): CopilotUIMessage {
  return {
    id: "assistant-a",
    role: "assistant",
    parts: [
      {
        type: "tool-" + CrmOperationalTools.apply,
        toolCallId: "call-a",
        state: approved === undefined ? "approval-requested" : "approval-responded",
        input,
        approval: { id: approvalId, ...(approved === undefined ? {} : { approved }) },
      },
    ] as CopilotUIMessage["parts"],
  };
}
describe("CRM operational Copilot tools", () => {
  it("requires trusted context and currently enabled AI before any retrieval or proposal", async () => {
    const { owner, enabled, tools } = fixture(),
      propose = tools[1].execute!;
    const input = { dealId: proposal.dealId, subject: proposal.subject, dueAt: proposal.dueAt };
    await expect(propose({ ...context, explicitWorkspace: false, input })).rejects.toThrow(
      "Verified workspace"
    );
    enabled.mockResolvedValueOnce(false);
    await expect(propose({ ...context, input })).rejects.toThrow("assistant disabled");
    owner.assertAi.mockRejectedValueOnce(new Error("CRM AI disabled"));
    await expect(propose({ ...context, input })).rejects.toThrow("CRM AI disabled");
    expect(owner.propose).not.toHaveBeenCalled();
    await expect(propose({ ...context, input })).resolves.toEqual(proposal);
    expect(owner.propose).toHaveBeenCalledWith(
      input,
      expect.objectContaining({
        tenantId: context.tenantId,
        workspaceId: context.workspaceId,
        userId: context.userId,
      }),
      context.runId
    );
  });
  it("accepts only a decision on an unchanged server-stored proposal and approval ID", () => {
    const stored = message(proposal);
    for (const incoming of [
      message({ ...proposal, subject: "Changed" }, true),
      message(proposal, true, "fabricated"),
      message(proposal, false),
      { ...message(proposal, true), id: "fabricated" },
    ]) {
      expect(prepareOperationalContinuations([stored], [incoming]).approved.size).toBe(0);
    }
    expect(prepareOperationalContinuations([], [message(proposal, true)]).approved.size).toBe(0);
    expect(
      prepareOperationalContinuations([stored], [message(proposal, true)]).approved.get("call-a")
    ).toEqual(proposal);
  });
  it("enforces exact SDK approval, current AI checks and owning apply while redacting persisted tool facts", async () => {
    const { tools, owner } = fixture(),
      deps = mockDeep<Parameters<typeof buildAiTools>[1]>();
    deps.observability.startSpan.mockReturnValue(deps.parentSpan);
    Object.assign(deps, context, {
      activeAppId: "crm",
      runTenantId: "workspace-a",
      operationalApprovals: new Map([["call-a", proposal]]),
    });
    const tool = buildAiTools(tools, deps)[CrmOperationalTools.apply],
      options = { toolCallId: "call-a", messages: [], context: {} };
    expect(tool.needsApproval).toBe(true);
    await expect(tool.execute!(proposal, { ...options, toolCallId: "other-call" })).rejects.toThrow(
      "exact proposal"
    );
    await expect(tool.execute!({ ...proposal, subject: "Changed" }, options)).rejects.toThrow(
      "exact proposal"
    );
    expect(owner.apply).not.toHaveBeenCalled();
    await tool.execute!(proposal, options);
    expect(owner.assertAi).toHaveBeenCalledOnce();
    expect(owner.apply).toHaveBeenCalledWith(
      proposal,
      expect.objectContaining({ tenantId: context.tenantId, workspaceId: context.workspaceId }),
      true,
      context.runId
    );
    expect(deps.authorize).toHaveBeenCalledOnce();
    expect(deps.toolExecutions.create).toHaveBeenCalledWith(
      expect.objectContaining({ inputJson: '{"redacted":true}' })
    );
    expect(deps.toolExecutions.complete).toHaveBeenCalledWith(
      "workspace-a",
      "run-a",
      "call-a",
      expect.objectContaining({ outputJson: '{"redacted":true}' })
    );
  });
});
