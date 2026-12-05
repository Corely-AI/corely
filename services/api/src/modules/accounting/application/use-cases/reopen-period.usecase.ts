import {
  BaseUseCase,
  ConflictError,
  NotFoundError,
  RequireTenant,
  ValidationError,
  ok,
  type Result,
  type UseCaseContext,
  type UseCaseError,
} from "@corely/kernel";
import type { ReopenPeriodInput, ReopenPeriodOutput } from "@corely/contracts";
import { mapPeriodToDto } from "../mappers/accounting.mapper";
import type { LedgerCommandDeps } from "./accounting-use-case.deps";
import { withReplayableAccountingCommand } from "./ledger-command";

@RequireTenant()
export class ReopenPeriodUseCase extends BaseUseCase<ReopenPeriodInput, ReopenPeriodOutput> {
  constructor(protected readonly deps: LedgerCommandDeps) {
    super({ logger: deps.logger });
  }

  protected handle(
    input: ReopenPeriodInput,
    ctx: UseCaseContext
  ): Promise<Result<ReopenPeriodOutput, UseCaseError>> {
    return withReplayableAccountingCommand(
      this.deps,
      ctx,
      "reopen-period",
      input,
      async ({ tenantId, userId, tx }) => {
        const period = await this.deps.periodRepo.findById(tenantId, input.periodId, tx);
        if (!period) {
          throw new NotFoundError("Period not found");
        }
        if (period.status === "Open") {
          throw new ConflictError("This accounting period is already open.");
        }
        if (input.reason.trim().length < 10) {
          throw new ValidationError(
            "A reason with at least 10 characters is required to reopen this period."
          );
        }
        const now = this.deps.clock.now();
        period.reopen(now);
        await this.deps.periodRepo.save(period, tx);
        await this.deps.audit.log(
          {
            tenantId,
            userId,
            action: "accounting.period.reopened",
            entityType: "AccountingPeriod",
            entityId: period.id,
            metadata: {
              fiscalYearId: period.fiscalYearId,
              reason: input.reason.trim(),
              changedAt: now.toISOString(),
            },
          },
          tx
        );

        return ok({ period: mapPeriodToDto(period) });
      }
    );
  }
}
