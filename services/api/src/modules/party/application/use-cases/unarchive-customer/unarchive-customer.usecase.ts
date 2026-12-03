import {
  BaseUseCase,
  type ClockPort,
  type LoggerPort,
  NotFoundError,
  type Result,
  type UseCaseContext,
  type UseCaseError,
  ValidationError,
  err,
  ok,
} from "@corely/kernel";
import { type UnarchiveCustomerInput, type UnarchiveCustomerOutput } from "@corely/contracts";
import { type PartyRepoPort } from "../../ports/party-repository.port";
import { toCustomerDto } from "../../mappers/customer-dto.mapper";

type Deps = { logger: LoggerPort; partyRepo: PartyRepoPort; clock: ClockPort };

export class UnarchiveCustomerUseCase extends BaseUseCase<
  UnarchiveCustomerInput,
  UnarchiveCustomerOutput
> {
  constructor(private readonly useCaseDeps: Deps) {
    super({ logger: useCaseDeps.logger });
  }

  protected async handle(
    input: UnarchiveCustomerInput,
    ctx: UseCaseContext
  ): Promise<Result<UnarchiveCustomerOutput, UseCaseError>> {
    if (!ctx.tenantId) {
      return err(new ValidationError("tenantId is required"));
    }

    const existing = await this.useCaseDeps.partyRepo.findCustomerById(
      ctx.tenantId,
      input.id,
      input.role
    );
    if (!existing) {
      return err(new NotFoundError("Customer not found"));
    }

    const expectedUpdatedAt = existing.updatedAt;
    const now = new Date(
      Math.max(this.useCaseDeps.clock.now().getTime(), expectedUpdatedAt.getTime() + 1)
    );
    existing.unarchive(now);
    await this.useCaseDeps.partyRepo.updateCustomer(
      ctx.tenantId,
      existing,
      ctx.transaction,
      expectedUpdatedAt
    );
    return ok({ customer: toCustomerDto(existing) });
  }
}
