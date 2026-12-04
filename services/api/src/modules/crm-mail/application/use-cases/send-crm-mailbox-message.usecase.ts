import { Injectable } from "@nestjs/common";
import { BaseUseCase, NoopLogger, RequireTenant, ok, type UseCaseContext } from "@corely/kernel";
import type { SendCrmMailboxMessageInput, SendCrmMailboxMessageOutput } from "@corely/contracts";
import { MailDeliveryService } from "../services/mail-delivery.service";
@RequireTenant()
@Injectable()
export class SendCrmMailboxMessageUseCase extends BaseUseCase<
  SendCrmMailboxMessageInput,
  SendCrmMailboxMessageOutput
> {
  constructor(private readonly delivery: MailDeliveryService) {
    super({ logger: new NoopLogger() });
  }
  protected async handle(input: SendCrmMailboxMessageInput, ctx: UseCaseContext) {
    return ok(await this.delivery.send(input, ctx));
  }
}
