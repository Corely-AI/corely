import {
  Body,
  Controller,
  Get,
  Header,
  Inject,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from "@nestjs/common";
import { AuthGuard } from "../../../identity/adapters/http/auth.guard";
import { toUseCaseContext, type ContextAwareRequest } from "../../../../shared/request-context";
import { resolveIdempotencyKey } from "../../../../shared/http/usecase-mappers";
import { TimeRecordsUseCase } from "../../application/time-records.usecase";
import { TimeCorrectionsUseCase } from "../../application/time-corrections.usecase";
import { parseTimeCommand } from "./parse-time-command";

/** Employee self-service and reviewer views. Every use case enforces its own permission. */
@Controller("time")
@UseGuards(AuthGuard)
export class TimeController {
  constructor(
    @Inject(TimeRecordsUseCase) private readonly records: TimeRecordsUseCase,
    @Inject(TimeCorrectionsUseCase) private readonly corrections: TimeCorrectionsUseCase
  ) {}

  @Get("me")
  @Header("Cache-Control", "private, no-store")
  me(@Query() query: Record<string, unknown>, @Req() req: ContextAwareRequest) {
    return parseTimeCommand(() => this.records.myMonth(query, toUseCaseContext(req)));
  }

  @Post("me/corrections")
  @Header("Cache-Control", "private, no-store")
  requestCorrection(@Body() body: unknown, @Req() req: ContextAwareRequest) {
    return parseTimeCommand(() =>
      this.corrections.request(body, resolveIdempotencyKey(req), toUseCaseContext(req))
    );
  }

  @Get("staff")
  @Header("Cache-Control", "private, no-store")
  overview(@Query() query: Record<string, unknown>, @Req() req: ContextAwareRequest) {
    return parseTimeCommand(() => this.records.overview(query, toUseCaseContext(req)));
  }

  @Get("staff/:staffId")
  @Header("Cache-Control", "private, no-store")
  staffMonth(
    @Param("staffId") staffId: string,
    @Query() query: Record<string, unknown>,
    @Req() req: ContextAwareRequest
  ) {
    return parseTimeCommand(() => this.records.staffMonth(staffId, query, toUseCaseContext(req)));
  }

  @Get("corrections")
  @Header("Cache-Control", "private, no-store")
  inbox(@Req() req: ContextAwareRequest) {
    return this.corrections.inbox(toUseCaseContext(req));
  }

  @Post("corrections/:id/decision")
  @Header("Cache-Control", "private, no-store")
  decide(@Param("id") id: string, @Body() body: unknown, @Req() req: ContextAwareRequest) {
    return parseTimeCommand(() =>
      this.corrections.decide(id, body, resolveIdempotencyKey(req), toUseCaseContext(req))
    );
  }
}
