import {
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  Param,
  Post,
  Req,
  UseGuards,
  UseInterceptors,
} from "@nestjs/common";
import { PrivateResponseInterceptor } from "../../../../shared/http/private-response.interceptor";
import { resolveIdempotencyKey } from "../../../../shared/http/usecase-mappers";
import { toUseCaseContext, type ContextAwareRequest } from "../../../../shared/request-context";
import { AuthGuard } from "../../../identity/adapters/http/auth.guard";
import { InitiativeTasksUseCase } from "../../application/initiative-tasks.usecase";

/** Thin HTTP adapter for the tasks linked to an initiative's milestones. */
@Controller("initiatives/:id")
@UseGuards(AuthGuard)
@UseInterceptors(PrivateResponseInterceptor)
export class InitiativeTasksController {
  constructor(@Inject(InitiativeTasksUseCase) private readonly tasks: InitiativeTasksUseCase) {}

  @Get("tasks")
  list(@Param("id") id: string, @Req() req: ContextAwareRequest) {
    return this.tasks.list(id, toUseCaseContext(req));
  }

  @Post("milestones/:milestoneId/tasks")
  create(
    @Param("id") id: string,
    @Param("milestoneId") milestoneId: string,
    @Body() body: unknown,
    @Req() req: ContextAwareRequest
  ) {
    return this.tasks.create(
      id,
      milestoneId,
      body,
      resolveIdempotencyKey(req),
      toUseCaseContext(req)
    );
  }

  @Post("milestones/:milestoneId/task-links")
  link(
    @Param("id") id: string,
    @Param("milestoneId") milestoneId: string,
    @Body() body: unknown,
    @Req() req: ContextAwareRequest
  ) {
    return this.tasks.linkExisting(
      id,
      milestoneId,
      body,
      resolveIdempotencyKey(req),
      toUseCaseContext(req)
    );
  }

  /** Removes the link; the task stays in Tasks. */
  @Delete("task-links/:taskId")
  unlink(
    @Param("id") id: string,
    @Param("taskId") taskId: string,
    @Req() req: ContextAwareRequest
  ) {
    return this.tasks.unlink(id, taskId, resolveIdempotencyKey(req), toUseCaseContext(req));
  }
}
