import { Controller, Get, Inject, Query, Req, UseGuards, UseInterceptors } from "@nestjs/common";
import { PrivateResponseInterceptor } from "../../../../shared/http/private-response.interceptor";
import { toUseCaseContext, type ContextAwareRequest } from "../../../../shared/request-context";
import { AuthGuard } from "../../../identity/adapters/http/auth.guard";
import { MyShiftRequestsUseCase } from "../../application/my-shift-requests.usecase";

/**
 * Thin HTTP adapter for SHIFT-04 staff self-service reads. Claims and swaps themselves are
 * created, submitted and reviewed through Requests (`/operational-requests`).
 */
@Controller("shifts/me")
@UseGuards(AuthGuard)
@UseInterceptors(PrivateResponseInterceptor)
export class MyShiftRequestsController {
  constructor(@Inject(MyShiftRequestsUseCase) private readonly requests: MyShiftRequestsUseCase) {}

  @Get("open-shifts")
  openShifts(@Query() query: unknown, @Req() req: ContextAwareRequest) {
    return this.requests.openShifts(query, toUseCaseContext(req));
  }

  @Get("swap-options")
  swapOptions(@Query() query: unknown, @Req() req: ContextAwareRequest) {
    return this.requests.swapOptions(query, toUseCaseContext(req));
  }
}
