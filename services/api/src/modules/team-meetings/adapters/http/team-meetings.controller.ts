import {
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
  UseInterceptors,
} from "@nestjs/common";
import { resolveIdempotencyKey } from "../../../../shared/http/usecase-mappers";
import { PrivateResponseInterceptor } from "../../../../shared/http/private-response.interceptor";
import { toUseCaseContext, type ContextAwareRequest } from "../../../../shared/request-context";
import { AuthGuard } from "../../../identity/adapters/http/auth.guard";
import { MeetingHistoryUseCase } from "../../application/meeting-history.usecase";
import { TeamMeetingsUseCase } from "../../application/team-meetings.usecase";

/** Thin HTTP adapter for internal meeting records, their agendas and decisions. */
@Controller("team-meetings")
@UseGuards(AuthGuard)
@UseInterceptors(PrivateResponseInterceptor)
export class TeamMeetingsController {
  constructor(
    @Inject(TeamMeetingsUseCase) private readonly meetings: TeamMeetingsUseCase,
    @Inject(MeetingHistoryUseCase) private readonly history: MeetingHistoryUseCase
  ) {}

  @Get()
  list(@Query() query: unknown, @Req() req: ContextAwareRequest) {
    return this.meetings.list(query, toUseCaseContext(req));
  }

  @Post()
  create(@Body() body: unknown, @Req() req: ContextAwareRequest) {
    return this.meetings.create(body, resolveIdempotencyKey(req), toUseCaseContext(req));
  }

  // Declared before `:meetingId` so the literal path is not read as an id.
  @Get("staff-options")
  staffOptions(@Req() req: ContextAwareRequest) {
    return this.meetings.staffOptions(toUseCaseContext(req));
  }

  // Also a literal path: it must stay above `:meetingId`.
  @Get("decisions")
  searchDecisions(@Query() query: unknown, @Req() req: ContextAwareRequest) {
    return this.history.searchDecisions(query, toUseCaseContext(req));
  }

  @Get(":meetingId")
  detail(@Param("meetingId") id: string, @Req() req: ContextAwareRequest) {
    return this.meetings.detail(id, toUseCaseContext(req));
  }

  @Patch(":meetingId")
  update(@Param("meetingId") id: string, @Body() body: unknown, @Req() req: ContextAwareRequest) {
    return this.meetings.update(id, body, resolveIdempotencyKey(req), toUseCaseContext(req));
  }

  @Post(":meetingId/copy")
  copy(@Param("meetingId") id: string, @Body() body: unknown, @Req() req: ContextAwareRequest) {
    return this.meetings.copy(id, body, resolveIdempotencyKey(req), toUseCaseContext(req));
  }

  @Post(":meetingId/close")
  close(@Param("meetingId") id: string, @Body() body: unknown, @Req() req: ContextAwareRequest) {
    return this.meetings.close(id, body, resolveIdempotencyKey(req), toUseCaseContext(req));
  }

  @Post(":meetingId/decisions")
  recordDecision(
    @Param("meetingId") id: string,
    @Body() body: unknown,
    @Req() req: ContextAwareRequest
  ) {
    return this.meetings.recordDecision(
      id,
      body,
      resolveIdempotencyKey(req),
      toUseCaseContext(req)
    );
  }

  @Patch(":meetingId/decisions/:decisionId")
  updateDecision(
    @Param("meetingId") id: string,
    @Param("decisionId") decisionId: string,
    @Body() body: unknown,
    @Req() req: ContextAwareRequest
  ) {
    return this.meetings.updateDecision(
      id,
      decisionId,
      body,
      resolveIdempotencyKey(req),
      toUseCaseContext(req)
    );
  }

  @Post(":meetingId/decisions/:decisionId/corrections")
  correctDecision(
    @Param("meetingId") id: string,
    @Param("decisionId") decisionId: string,
    @Body() body: unknown,
    @Req() req: ContextAwareRequest
  ) {
    return this.meetings.correctDecision(
      id,
      decisionId,
      body,
      resolveIdempotencyKey(req),
      toUseCaseContext(req)
    );
  }

  @Post(":meetingId/agenda")
  addAgendaItem(
    @Param("meetingId") id: string,
    @Body() body: unknown,
    @Req() req: ContextAwareRequest
  ) {
    return this.meetings.addAgendaItem(id, body, resolveIdempotencyKey(req), toUseCaseContext(req));
  }

  @Put(":meetingId/agenda/order")
  reorderAgenda(
    @Param("meetingId") id: string,
    @Body() body: unknown,
    @Req() req: ContextAwareRequest
  ) {
    return this.meetings.reorderAgenda(id, body, resolveIdempotencyKey(req), toUseCaseContext(req));
  }

  @Patch(":meetingId/agenda/:itemId")
  updateAgendaItem(
    @Param("meetingId") id: string,
    @Param("itemId") itemId: string,
    @Body() body: unknown,
    @Req() req: ContextAwareRequest
  ) {
    return this.meetings.updateAgendaItem(
      id,
      itemId,
      body,
      resolveIdempotencyKey(req),
      toUseCaseContext(req)
    );
  }

  @Post(":meetingId/agenda/:itemId/accept")
  acceptAgendaItem(
    @Param("meetingId") id: string,
    @Param("itemId") itemId: string,
    @Body() body: unknown,
    @Req() req: ContextAwareRequest
  ) {
    return this.meetings.acceptAgendaItem(
      id,
      itemId,
      body,
      resolveIdempotencyKey(req),
      toUseCaseContext(req)
    );
  }

  @Delete(":meetingId/agenda/:itemId")
  removeAgendaItem(
    @Param("meetingId") id: string,
    @Param("itemId") itemId: string,
    @Body() body: unknown,
    @Req() req: ContextAwareRequest
  ) {
    return this.meetings.removeAgendaItem(
      id,
      itemId,
      body,
      resolveIdempotencyKey(req),
      toUseCaseContext(req)
    );
  }
}
