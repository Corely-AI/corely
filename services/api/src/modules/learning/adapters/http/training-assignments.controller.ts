import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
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
import { TrainingAssignmentsUseCase } from "../../application/training-assignments.usecase";

/** Thin HTTP adapter for assigned training and completion records. */
@Controller("learning")
@UseGuards(AuthGuard)
@UseInterceptors(PrivateResponseInterceptor)
export class TrainingAssignmentsController {
  constructor(
    @Inject(TrainingAssignmentsUseCase) private readonly assignments: TrainingAssignmentsUseCase
  ) {}

  @Get("my-training")
  mine(@Req() req: ContextAwareRequest) {
    return this.assignments.mine(toUseCaseContext(req));
  }

  @Get("assign-options")
  assignOptions(@Req() req: ContextAwareRequest) {
    return this.assignments.assignOptions(toUseCaseContext(req));
  }

  @Get("assignments")
  list(@Query() query: unknown, @Req() req: ContextAwareRequest) {
    return this.assignments.list(query, toUseCaseContext(req));
  }

  @Post("assignments")
  assign(@Body() body: unknown, @Req() req: ContextAwareRequest) {
    return this.assignments.assign(body, resolveIdempotencyKey(req), toUseCaseContext(req));
  }

  @Get("assignments/:assignmentId")
  detail(@Param("assignmentId") id: string, @Req() req: ContextAwareRequest) {
    return this.assignments.detail(id, toUseCaseContext(req));
  }

  @Post("assignments/:assignmentId/withdraw")
  withdraw(
    @Param("assignmentId") id: string,
    @Body() body: unknown,
    @Req() req: ContextAwareRequest
  ) {
    return this.assignments.withdraw(id, body, resolveIdempotencyKey(req), toUseCaseContext(req));
  }

  @Post("assignments/:assignmentId/steps/:stepId/attest")
  attest(
    @Param("assignmentId") id: string,
    @Param("stepId") stepId: string,
    @Body() body: unknown,
    @Req() req: ContextAwareRequest
  ) {
    return this.assignments.attest(
      id,
      stepId,
      body,
      resolveIdempotencyKey(req),
      toUseCaseContext(req)
    );
  }

  @Post("assignments/:assignmentId/confirm")
  confirm(
    @Param("assignmentId") id: string,
    @Body() body: unknown,
    @Req() req: ContextAwareRequest
  ) {
    return this.assignments.confirm(id, body, resolveIdempotencyKey(req), toUseCaseContext(req));
  }
}
