import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
  UseInterceptors,
} from "@nestjs/common";
import { resolveIdempotencyKey } from "../../../../shared/http/usecase-mappers";
import { PrivateResponseInterceptor } from "../../../../shared/http/private-response.interceptor";
import { toUseCaseContext, type ContextAwareRequest } from "../../../../shared/request-context";
import { AuthGuard } from "../../../identity/adapters/http/auth.guard";
import { PlannedShiftsUseCase } from "../../application/planned-shifts.usecase";
import { RosterPeriodsUseCase } from "../../application/roster-periods.usecase";

/** Thin HTTP adapter for roster periods and the planned shifts of their working draft. */
@Controller("shifts/periods")
@UseGuards(AuthGuard)
@UseInterceptors(PrivateResponseInterceptor)
export class RosterPeriodsController {
  constructor(
    @Inject(RosterPeriodsUseCase) private readonly periods: RosterPeriodsUseCase,
    @Inject(PlannedShiftsUseCase) private readonly shifts: PlannedShiftsUseCase
  ) {}

  @Get()
  list(@Query() query: unknown, @Req() req: ContextAwareRequest) {
    return this.periods.list(query, toUseCaseContext(req));
  }

  @Post()
  create(@Body() body: unknown, @Req() req: ContextAwareRequest) {
    return this.periods.create(body, resolveIdempotencyKey(req), toUseCaseContext(req));
  }

  @Get(":periodId")
  detail(@Param("periodId") periodId: string, @Req() req: ContextAwareRequest) {
    return this.periods.detail(periodId, toUseCaseContext(req));
  }

  @Patch(":periodId")
  rename(
    @Param("periodId") periodId: string,
    @Body() body: unknown,
    @Req() req: ContextAwareRequest
  ) {
    return this.periods.rename(periodId, body, resolveIdempotencyKey(req), toUseCaseContext(req));
  }

  @Post(":periodId/archive")
  archive(
    @Param("periodId") periodId: string,
    @Body() body: unknown,
    @Req() req: ContextAwareRequest
  ) {
    return this.periods.archive(periodId, body, resolveIdempotencyKey(req), toUseCaseContext(req));
  }

  @Post(":periodId/shifts")
  addShift(
    @Param("periodId") periodId: string,
    @Body() body: unknown,
    @Req() req: ContextAwareRequest
  ) {
    return this.shifts.add(periodId, body, resolveIdempotencyKey(req), toUseCaseContext(req));
  }

  @Patch(":periodId/shifts/:shiftId")
  updateShift(
    @Param("periodId") periodId: string,
    @Param("shiftId") shiftId: string,
    @Body() body: unknown,
    @Req() req: ContextAwareRequest
  ) {
    return this.shifts.update(
      periodId,
      shiftId,
      body,
      resolveIdempotencyKey(req),
      toUseCaseContext(req)
    );
  }

  @Post(":periodId/shifts/:shiftId/remove")
  removeShift(
    @Param("periodId") periodId: string,
    @Param("shiftId") shiftId: string,
    @Body() body: unknown,
    @Req() req: ContextAwareRequest
  ) {
    return this.shifts.remove(
      periodId,
      shiftId,
      body,
      resolveIdempotencyKey(req),
      toUseCaseContext(req)
    );
  }

  @Post(":periodId/apply-template")
  applyTemplate(
    @Param("periodId") periodId: string,
    @Body() body: unknown,
    @Req() req: ContextAwareRequest
  ) {
    return this.shifts.applyTemplate(
      periodId,
      body,
      resolveIdempotencyKey(req),
      toUseCaseContext(req)
    );
  }
}
