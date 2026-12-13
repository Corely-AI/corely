import { Controller, Get, Inject, Param, Req, UseGuards, UseInterceptors } from "@nestjs/common";
import { PrivateResponseInterceptor } from "../../../../shared/http/private-response.interceptor";
import { toUseCaseContext, type ContextAwareRequest } from "../../../../shared/request-context";
import { AuthGuard } from "../../../identity/adapters/http/auth.guard";
import { RosterBookingExceptionsUseCase } from "../../application/roster-booking-exceptions.usecase";
import { RosterPublishPreviewUseCase } from "../../application/roster-publish-preview.usecase";

/** Thin HTTP adapter for read-only publication previews and Booking exceptions of a period. */
@Controller("shifts/periods/:periodId")
@UseGuards(AuthGuard)
@UseInterceptors(PrivateResponseInterceptor)
export class RosterBookingController {
  constructor(
    @Inject(RosterPublishPreviewUseCase) private readonly preview: RosterPublishPreviewUseCase,
    @Inject(RosterBookingExceptionsUseCase)
    private readonly exceptions: RosterBookingExceptionsUseCase
  ) {}

  @Get("publish-preview")
  publishPreview(@Param("periodId") periodId: string, @Req() req: ContextAwareRequest) {
    return this.preview.preview(periodId, toUseCaseContext(req));
  }

  @Get("booking-exceptions")
  bookingExceptions(@Param("periodId") periodId: string, @Req() req: ContextAwareRequest) {
    return this.exceptions.list(periodId, toUseCaseContext(req));
  }
}
