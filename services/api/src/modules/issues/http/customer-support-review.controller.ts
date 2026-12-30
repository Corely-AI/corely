import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Req,
  UseGuards,
  UseInterceptors,
} from "@nestjs/common";
import { PrivateResponseInterceptor } from "../../../shared/http/private-response.interceptor";
import { toUseCaseContext, type ContextAwareRequest } from "../../../shared/request-context";
import { AuthGuard } from "../../identity/adapters/http/auth.guard";
import { CustomerSupportReviews } from "../application/support-email/customer-support-reviews";

@Controller("support/customers/tickets/:ticketId/review")
@UseGuards(AuthGuard)
@UseInterceptors(PrivateResponseInterceptor)
export class CustomerSupportReviewController {
  constructor(private readonly reviews: CustomerSupportReviews) {}

  @Get()
  view(@Param("ticketId") ticketId: string, @Req() req: ContextAwareRequest) {
    return this.reviews.view(ticketId, toUseCaseContext(req));
  }

  @Post()
  command(
    @Param("ticketId") ticketId: string,
    @Body() input: unknown,
    @Req() req: ContextAwareRequest
  ) {
    return this.reviews.command(ticketId, input, toUseCaseContext(req));
  }
}
