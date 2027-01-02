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
import { resolveIdempotencyKey } from "../../../../shared/http/usecase-mappers";
import { PrivateResponseInterceptor } from "../../../../shared/http/private-response.interceptor";
import { toUseCaseContext, type ContextAwareRequest } from "../../../../shared/request-context";
import { AuthGuard } from "../../../identity/adapters/http/auth.guard";
import { MeetingActionsUseCase } from "../../application/meeting-actions.usecase";

/** Thin HTTP adapter for a meeting's follow-up tasks and for deleting a meeting. */
@Controller("team-meetings/:meetingId")
@UseGuards(AuthGuard)
@UseInterceptors(PrivateResponseInterceptor)
export class MeetingActionsController {
  constructor(@Inject(MeetingActionsUseCase) private readonly actions: MeetingActionsUseCase) {}

  @Get("actions")
  list(@Param("meetingId") id: string, @Req() req: ContextAwareRequest) {
    return this.actions.list(id, toUseCaseContext(req));
  }

  @Get("previous-actions")
  previousOpen(@Param("meetingId") id: string, @Req() req: ContextAwareRequest) {
    return this.actions.previousOpen(id, toUseCaseContext(req));
  }

  @Post("actions")
  create(@Param("meetingId") id: string, @Body() body: unknown, @Req() req: ContextAwareRequest) {
    return this.actions.create(id, body, resolveIdempotencyKey(req), toUseCaseContext(req));
  }

  @Post("actions/link")
  link(@Param("meetingId") id: string, @Body() body: unknown, @Req() req: ContextAwareRequest) {
    return this.actions.linkExisting(id, body, resolveIdempotencyKey(req), toUseCaseContext(req));
  }

  // Deleting detaches the meeting from its tasks, so it lives with the Tasks-backed use case.
  @Delete()
  delete(@Param("meetingId") id: string, @Body() body: unknown, @Req() req: ContextAwareRequest) {
    return this.actions.delete(id, body, resolveIdempotencyKey(req), toUseCaseContext(req));
  }
}
