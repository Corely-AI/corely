import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards,
  UseInterceptors,
} from "@nestjs/common";
import { PrivateResponseInterceptor } from "../../../shared/http/private-response.interceptor";
import { toUseCaseContext, type ContextAwareRequest } from "../../../shared/request-context";
import { AuthGuard } from "../../identity/adapters/http/auth.guard";
import { SupportEmailInbox } from "../application/support-email/support-email-inbox";

@Controller("support/customers")
@UseGuards(AuthGuard)
@UseInterceptors(PrivateResponseInterceptor)
export class SupportEmailReviewController {
  constructor(private readonly inbox: SupportEmailInbox) {}

  @Get("email-intake")
  review(@Query() raw: unknown, @Req() req: ContextAwareRequest) {
    return this.inbox.review(raw, toUseCaseContext(req));
  }

  @Post("email-intake/:id")
  @HttpCode(204)
  reviewAction(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() raw: unknown,
    @Req() req: ContextAwareRequest
  ) {
    return this.inbox.reviewAction(id, raw, toUseCaseContext(req));
  }

  @Get("tickets/:ticketId/email")
  conversation(@Param("ticketId") ticketId: string, @Req() req: ContextAwareRequest) {
    return this.inbox.conversation(ticketId, toUseCaseContext(req));
  }
}
