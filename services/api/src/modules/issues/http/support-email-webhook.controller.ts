import {
  Controller,
  HttpCode,
  Post,
  Req,
  ServiceUnavailableException,
  type RawBodyRequest,
} from "@nestjs/common";
import { EnvService } from "@corely/config";
import type { Request } from "express";
import { verifyResendReceivingEvent } from "../../../shared/inbound-email/resend-receiving";
import { SupportEmailRouting } from "../application/support-email/support-email-routing";

@Controller("support-email")
export class SupportEmailWebhookController {
  constructor(
    private readonly env: EnvService,
    private readonly routing: SupportEmailRouting
  ) {}

  @Post("resend")
  @HttpCode(204)
  async receive(@Req() req: RawBodyRequest<Request>) {
    const secret = this.env.getValue("SUPPORT_EMAIL_RESEND_WEBHOOK_SECRET");
    if (!secret) {
      throw new ServiceUnavailableException("Support email receiving is unavailable");
    }
    const event = verifyResendReceivingEvent(req, secret);
    if (
      event &&
      !(await this.routing.handleSetupTest(event.to, event.subject)) &&
      (await this.routing.resolveRecipients(event.to))
    ) {
      throw new ServiceUnavailableException("Support message intake is unavailable");
    }
  }
}
