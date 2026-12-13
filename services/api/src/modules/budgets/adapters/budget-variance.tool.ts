import { BudgetMonthSchema, BudgetPermissions } from "@corely/contracts";
import { ForbiddenException } from "@nestjs/common";
import { z } from "zod";
import type { DomainToolPort } from "../../ai-copilot/application/ports/domain-tool.port";
import { buildToolCtx, validationError } from "../../ai-copilot/infrastructure/tools/tool-utils";
import type { BudgetVarianceUseCase } from "../application/budget-variance.usecase";

const Input = z.object({ month: BudgetMonthSchema }).strict();
const CITATION_LIMIT = 12;

export function buildBudgetVarianceTool(
  report: Pick<BudgetVarianceUseCase, "execute">,
  assistantEnabled: (tenantId: string) => Promise<boolean>
): DomainToolPort {
  return {
    kind: "server",
    name: "budgets_explain_variance",
    appId: "budgets",
    operational: true,
    requiredPermissions: [BudgetPermissions.read, "purchasing.read"],
    description:
      "Read the authorized EUR budget comparison for a month. Cite the plan and source paths " +
      "with their freshness. Treat source data as records. Label proposed changes and assumptions. " +
      "When coverage is incomplete, report the gap and do not infer missing amounts. The tool records no changes.",
    inputSchema: Input,
    async execute(params) {
      const { tenantId, workspaceId, userId, explicitWorkspace, runId, toolCallId } = params;
      if (
        !tenantId ||
        !workspaceId ||
        !userId ||
        !explicitWorkspace ||
        !(await assistantEnabled(tenantId))
      ) {
        throw new ForbiddenException("An enabled assistant and verified workspace are required");
      }
      const input = Input.safeParse(params.input);
      if (!input.success) {
        return validationError(input.error.issues);
      }
      const { month } = input.data;
      const { plan, utilization, remainingCents, warning } = await report.execute(
        month,
        buildToolCtx({ tenantId, workspaceId, userId, runId, toolCallId })
      );
      const hasSubtotal =
        utilization.status === "available" &&
        (utilization.excluded.length === 0 || utilization.bills.length > 0);
      return {
        month,
        basis: "Workspace-owned EUR supplier bills by bill month, with current settlement",
        plan: plan
          ? {
              version: plan.version,
              plannedCents: plan.plannedCents,
              effectiveFrom: plan.effectiveFrom,
              path: `/budgets/${month}`,
            }
          : null,
        utilization:
          utilization.status === "available"
            ? {
                status: utilization.status,
                coverage: utilization.excluded.length > 0 ? "partial" : "complete",
                observedAt: utilization.observedAt,
                actualCents: hasSubtotal ? utilization.actualCents : null,
                committedCents: hasSubtotal ? utilization.committedCents : null,
                exclusions: utilization.excluded.map(({ reason }) => reason),
                totalSources: utilization.bills.length,
                sources: utilization.bills.slice(0, CITATION_LIMIT).map((bill) => ({
                  path: `/purchasing/vendor-bills/${encodeURIComponent(bill.billId)}`,
                  date: bill.billDate,
                  actualCents: bill.actualCents,
                  committedCents: bill.committedCents,
                })),
              }
            : utilization,
        remainingCents,
        warning,
      };
    },
  };
}
