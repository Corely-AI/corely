import { Controller, Get, Param, Req, UseGuards, UseInterceptors } from "@nestjs/common";
import { PrivateResponseInterceptor } from "../../../shared/http/private-response.interceptor";
import {
  toAuthenticatedWorkspaceContext,
  type ContextAwareRequest,
} from "../../../shared/request-context";
import { AuthGuard } from "../../identity/adapters/http/auth.guard";
import { CustomerSupportNotifications } from "../application/support-email/customer-support-notifications";

@Controller("support/customers/notices")
@UseGuards(AuthGuard)
@UseInterceptors(PrivateResponseInterceptor)
export class CustomerSupportNoticeController {
  constructor(private readonly notices: CustomerSupportNotifications) {}

  @Get(":target")
  landing(@Param("target") target: string, @Req() req: ContextAwareRequest) {
    return this.notices.landing(target, toAuthenticatedWorkspaceContext(req));
  }
}
