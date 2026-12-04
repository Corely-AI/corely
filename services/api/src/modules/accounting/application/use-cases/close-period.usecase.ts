import {
  BaseUseCase,
  NotFoundError,
  RequireTenant,
  ValidationError,
  ok,
  type Result,
  type UseCaseContext,
  type UseCaseError,
} from "@corely/kernel";
import type { ClosePeriodInput, ClosePeriodOutput } from "@corely/contracts";
import { mapPeriodToDto } from "../mappers/accounting.mapper";
import type { LedgerCommandDeps } from "./accounting-use-case.deps";
import { withAccountingLedger } from "./ledger-command";

@RequireTenant()
export class ClosePeriodUseCase extends BaseUseCase<ClosePeriodInput, ClosePeriodOutput> {
  constructor(protected readonly deps: LedgerCommandDeps) {
    super({ logger: deps.logger });
  }

  protected handle(
    input: ClosePeriodInput,
    ctx: UseCaseContext
  ): Promise<Result<ClosePeriodOutput, UseCaseError>> {
    return withAccountingLedger(this.deps, ctx, async ({ tenantId, userId, settings, tx }) => {
      const period = await this.deps.periodRepo.findById(tenantId, input.periodId, tx);
      if (!period) {
        throw new NotFoundError("Period not found");
      }
      if (period.status === "Closed") {
        return ok({ period: mapPeriodToDto(period) });
      }
      if (settings.reportingProfile && (!input.reason || input.reason.trim().length < 10)) {
        throw new ValidationError(
          "A reason with at least 10 characters is required to close this period."
        );
      }
      const now = this.deps.clock.now();
      period.close(userId, now);
      await this.deps.periodRepo.save(period, tx);
      await this.deps.audit.log(
        {
          tenantId,
          userId,
          action: "accounting.period.closed",
          entityType: "AccountingPeriod",
          entityId: period.id,
          metadata: {
            fiscalYearId: period.fiscalYearId,
            reason: input.reason?.trim() ?? null,
            changedAt: now.toISOString(),
          },
        },
        tx
      );

      return ok({ period: mapPeriodToDto(period) });
    });
  }
}
