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
import type { ClosePeriodInput, ClosePeriodOutput } from "@corely/contracts";
import { mapPeriodToDto } from "../mappers/accounting.mapper";
import type { LedgerCommandDeps } from "./accounting-use-case.deps";
import { withReplayableAccountingCommand } from "./ledger-command";

@RequireTenant()
export class ClosePeriodUseCase extends BaseUseCase<ClosePeriodInput, ClosePeriodOutput> {
  constructor(protected readonly deps: LedgerCommandDeps) {
    super({ logger: deps.logger });
  }

  protected handle(
    input: ClosePeriodInput,
    ctx: UseCaseContext
  ): Promise<Result<ClosePeriodOutput, UseCaseError>> {
    return withReplayableAccountingCommand(
      this.deps,
      ctx,
      "close-period",
      input,
      async ({ tenantId, userId, tx }) => {
        const period = await this.deps.periodRepo.findById(tenantId, input.periodId, tx);
        if (!period) {
          throw new NotFoundError("Period not found");
        }
        if (period.status === "Closed") {
          throw new ConflictError("This accounting period is already closed.");
        }
        const reason = input.reason?.trim();
        if (!reason || reason.length < 10) {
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
              reason,
              changedAt: period.toProps().updatedAt.toISOString(),
            },
          },
          tx
        );

        return ok({ period: mapPeriodToDto(period) });
      }
    );
  }
}
