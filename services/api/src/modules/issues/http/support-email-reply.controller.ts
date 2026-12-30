import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  ServiceUnavailableException,
  UseGuards,
  UseInterceptors,
  type RawBodyRequest,
} from "@nestjs/common";
import { EnvService } from "@corely/config";
import type { Request } from "express";
import { PrivateResponseInterceptor } from "../../../shared/http/private-response.interceptor";
import {
  toAuthenticatedWorkspaceContext,
  type ContextAwareRequest,
} from "../../../shared/request-context";
import { verifyResendWebhookEvent } from "../../../shared/inbound-email/resend-receiving";
import { AuthGuard } from "../../identity/adapters/http/auth.guard";
import {
  SUPPORT_REPLY_TAG,
  SupportEmailReplies,
} from "../application/support-email/support-email-replies";
import { parseSupportReplyEvent } from "../infrastructure/support-email/resend-support-email-reply-provider";

@Controller("support/customers/tickets/:ticketId/email-replies")
@UseGuards(AuthGuard)
@UseInterceptors(PrivateResponseInterceptor)
export class SupportEmailReplyController {
  constructor(private readonly replies: SupportEmailReplies) {}

  @Get()
  list(
    @Param("ticketId") ticketId: string,
    @Query("details") details: string | undefined,
    @Req() req: ContextAwareRequest
  ) {
    return this.replies.list(ticketId, toAuthenticatedWorkspaceContext(req), details === "1");
  }

  @Post()
  @HttpCode(202)
  approve(
    @Param("ticketId") ticketId: string,
    @Body() raw: unknown,
    @Req() req: ContextAwareRequest
  ) {
    return this.replies.approve(ticketId, raw, toAuthenticatedWorkspaceContext(req));
  }

  @Post(":replyId/recover")
  @HttpCode(204)
  recover(
    @Param("ticketId") ticketId: string,
    @Param("replyId") replyId: string,
    @Req() req: ContextAwareRequest
  ) {
    return this.replies.recover(ticketId, replyId, toAuthenticatedWorkspaceContext(req));
  }

  @Post(":replyId/acknowledge-uncertainty")
  @HttpCode(204)
  acknowledgeUncertainty(
    @Param("ticketId") ticketId: string,
    @Param("replyId") replyId: string,
    @Req() req: ContextAwareRequest
  ) {
    return this.replies.acknowledgeUncertainty(
      ticketId,
      replyId,
      toAuthenticatedWorkspaceContext(req)
    );
  }
}

@Controller("support-email/resend-delivery")
export class SupportEmailDeliveryController {
  constructor(
    private readonly replies: SupportEmailReplies,
    private readonly env: EnvService
  ) {}

  @Post()
  @HttpCode(204)
  async event(@Req() req: RawBodyRequest<Request>) {
    const secret = this.env.getValue("SUPPORT_EMAIL_OUTBOUND_WEBHOOK_SECRET");
    if (!secret) {
      throw new ServiceUnavailableException("Support email callbacks are unavailable");
    }
    const event = parseSupportReplyEvent(verifyResendWebhookEvent(req, secret), SUPPORT_REPLY_TAG);
    if (event) {
      await this.replies.recordProviderEvent(event.id, event.event);
    }
  }
}
