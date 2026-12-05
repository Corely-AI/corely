import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  Patch,
  Post,
  Req,
  UseGuards,
  UseInterceptors,
} from "@nestjs/common";
import { resolveIdempotencyKey } from "../../../../shared/http/usecase-mappers";
import { PrivateResponseInterceptor } from "../../../../shared/http/private-response.interceptor";
import { toUseCaseContext, type ContextAwareRequest } from "../../../../shared/request-context";
import { AuthGuard } from "../../../identity/adapters/http/auth.guard";
import { CoverageSettingsUseCase } from "../../application/coverage-settings.usecase";
import { RosterCoverageUseCase } from "../../application/roster-coverage.usecase";
import { ShiftAssignmentsUseCase } from "../../application/shift-assignments.usecase";

/** Thin HTTP adapter for coverage, assignment candidates and assignment commands (SHIFT-02). */
@Controller("shifts/periods")
@UseGuards(AuthGuard)
@UseInterceptors(PrivateResponseInterceptor)
export class RosterCoverageController {
  constructor(
    @Inject(RosterCoverageUseCase) private readonly coverage: RosterCoverageUseCase,
    @Inject(CoverageSettingsUseCase) private readonly settings: CoverageSettingsUseCase,
    @Inject(ShiftAssignmentsUseCase) private readonly assignments: ShiftAssignmentsUseCase
  ) {}

  @Get(":periodId/coverage")
  evaluate(@Param("periodId") periodId: string, @Req() req: ContextAwareRequest) {
    return this.coverage.coverage(periodId, toUseCaseContext(req));
  }

  @Get(":periodId/shifts/:shiftId/candidates")
  candidates(
    @Param("periodId") periodId: string,
    @Param("shiftId") shiftId: string,
    @Req() req: ContextAwareRequest
  ) {
    return this.coverage.candidates(periodId, shiftId, toUseCaseContext(req));
  }

  @Patch(":periodId/coverage-requirements")
  requirements(
    @Param("periodId") periodId: string,
    @Body() body: unknown,
    @Req() req: ContextAwareRequest
  ) {
    return this.settings.updateRequirements(
      periodId,
      body,
      resolveIdempotencyKey(req),
      toUseCaseContext(req)
    );
  }

  @Patch(":periodId/eligibility")
  eligibility(
    @Param("periodId") periodId: string,
    @Body() body: unknown,
    @Req() req: ContextAwareRequest
  ) {
    return this.settings.updateEligibility(
      periodId,
      body,
      resolveIdempotencyKey(req),
      toUseCaseContext(req)
    );
  }

  @Post(":periodId/shifts/:shiftId/assign")
  assign(
    @Param("periodId") periodId: string,
    @Param("shiftId") shiftId: string,
    @Body() body: unknown,
    @Req() req: ContextAwareRequest
  ) {
    return this.assignments.assign(
      periodId,
      shiftId,
      body,
      resolveIdempotencyKey(req),
      toUseCaseContext(req)
    );
  }

  @Post(":periodId/shifts/:shiftId/unassign")
  unassign(
    @Param("periodId") periodId: string,
    @Param("shiftId") shiftId: string,
    @Body() body: unknown,
    @Req() req: ContextAwareRequest
  ) {
    return this.assignments.unassign(
      periodId,
      shiftId,
      body,
      resolveIdempotencyKey(req),
      toUseCaseContext(req)
    );
  }
}
