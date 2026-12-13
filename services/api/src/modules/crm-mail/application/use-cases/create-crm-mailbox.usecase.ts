import { Inject, Injectable } from "@nestjs/common";
import {
  BaseUseCase,
  NoopLogger,
  RequireTenant,
  type Result,
  type UseCaseContext,
  type UseCaseError,
  ValidationError,
  ForbiddenError,
  ok,
} from "@corely/kernel";
import type { CreateCrmMailboxInput, CreateCrmMailboxOutput } from "@corely/contracts";
import { MailboxPolicyService } from "../services/mailbox-policy.service";
import {
  CRM_MAILBOX_REPOSITORY_PORT,
  type CrmMailboxRepositoryPort,
} from "../ports/crm-mailbox-repository.port";

@RequireTenant()
@Injectable()
export class CreateCrmMailboxUseCase extends BaseUseCase<
  CreateCrmMailboxInput,
  CreateCrmMailboxOutput
> {
  constructor(
    @Inject(CRM_MAILBOX_REPOSITORY_PORT)
    private readonly repository: CrmMailboxRepositoryPort,
    private readonly policy: MailboxPolicyService
  ) {
    super({ logger: new NoopLogger() });
  }

  protected async handle(
    input: CreateCrmMailboxInput,
    ctx: UseCaseContext
  ): Promise<Result<CreateCrmMailboxOutput, UseCaseError>> {
    if (!input.workspaceId) {
      throw new ValidationError("workspaceId is required");
    }

    const actor = await this.policy.assertManager(ctx);
    if (input.workspaceId !== actor.workspaceId) {
      throw new ForbiddenError("Mailbox workspace must match the current workspace");
    }
    const descriptor = await this.policy.connection(
      {
        tenantId: actor.tenantId,
        workspaceId: actor.workspaceId,
        integrationConnectionId: input.integrationConnectionId,
        address: input.address,
      },
      true
    );

    const mailbox = await this.repository.createMailbox({
      tenantId: ctx.tenantId!,
      workspaceId: input.workspaceId,
      integrationConnectionId: input.integrationConnectionId,
      providerKind: descriptor.kind,
      address: input.address,
      displayName: input.displayName,
    });

    return ok({ mailbox });
  }
}
