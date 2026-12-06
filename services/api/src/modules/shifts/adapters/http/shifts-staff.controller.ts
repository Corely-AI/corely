import { Controller, Get, Inject, Req, UseGuards, UseInterceptors } from "@nestjs/common";
import { PrivateResponseInterceptor } from "../../../../shared/http/private-response.interceptor";
import { toUseCaseContext, type ContextAwareRequest } from "../../../../shared/request-context";
import { AuthGuard } from "../../../identity/adapters/http/auth.guard";
import { ShiftsStaffService } from "../../application/shifts-staff.service";

/** Neutral People staff options for roster planners (no personnel fields). */
@Controller("shifts/staff")
@UseGuards(AuthGuard)
@UseInterceptors(PrivateResponseInterceptor)
export class ShiftsStaffController {
  constructor(@Inject(ShiftsStaffService) private readonly staff: ShiftsStaffService) {}

  @Get()
  options(@Req() req: ContextAwareRequest) {
    return this.staff.options(toUseCaseContext(req));
  }
}
