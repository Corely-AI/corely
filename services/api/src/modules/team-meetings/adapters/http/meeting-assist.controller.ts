import {
  Body,
  Controller,
  Get,
  HttpCode,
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
import { MeetingAssistUseCase } from "../../application/meeting-assist.usecase";
import { MeetingMinutesUseCase } from "../../application/meeting-minutes.usecase";

/** Thin HTTP adapter for drafts and for sending minutes. Drafts write nothing. */
@Controller("team-meetings/:meetingId")
@UseGuards(AuthGuard)
@UseInterceptors(PrivateResponseInterceptor)
export class MeetingAssistController {
  constructor(
    @Inject(MeetingAssistUseCase) private readonly assist: MeetingAssistUseCase,
    @Inject(MeetingMinutesUseCase) private readonly minutes: MeetingMinutesUseCase
  ) {}

  @Post("assist/agenda-draft")
  @HttpCode(200)
  draftAgenda(@Param("meetingId") id: string, @Req() req: ContextAwareRequest) {
    return this.assist.draftAgenda(id, toUseCaseContext(req));
  }

  @Post("assist/minutes-draft")
  @HttpCode(200)
  draftMinutes(@Param("meetingId") id: string, @Req() req: ContextAwareRequest) {
    return this.assist.draftMinutes(id, toUseCaseContext(req));
  }

  @Get("minutes")
  overview(@Param("meetingId") id: string, @Req() req: ContextAwareRequest) {
    return this.minutes.overview(id, toUseCaseContext(req));
  }

  @Post("minutes")
  send(@Param("meetingId") id: string, @Body() body: unknown, @Req() req: ContextAwareRequest) {
    return this.minutes.send(id, body, resolveIdempotencyKey(req), toUseCaseContext(req));
  }
}
