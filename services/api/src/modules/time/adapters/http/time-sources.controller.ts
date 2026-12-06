import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  Post,
  Put,
  Req,
  UseGuards,
} from "@nestjs/common";
import { AuthGuard } from "../../../identity/adapters/http/auth.guard";
import { toUseCaseContext, type ContextAwareRequest } from "../../../../shared/request-context";
import { resolveIdempotencyKey } from "../../../../shared/http/usecase-mappers";
import { TimeSourcesUseCase } from "../../application/time-sources.usecase";
import { TimeSyncUseCase } from "../../application/time-sync.usecase";
import { parseTimeCommand } from "./parse-time-command";

/** Source management (time.sources.manage): connection, provider users, links and sync. */
@Controller("time/sources")
@UseGuards(AuthGuard)
export class TimeSourcesController {
  constructor(
    @Inject(TimeSourcesUseCase) private readonly sources: TimeSourcesUseCase,
    @Inject(TimeSyncUseCase) private readonly syncs: TimeSyncUseCase
  ) {}

  @Get()
  @Header("Cache-Control", "private, no-store")
  view(@Req() req: ContextAwareRequest) {
    return this.sources.view(toUseCaseContext(req));
  }

  @Put("clockify")
  @Header("Cache-Control", "private, no-store")
  save(@Body() body: unknown, @Req() req: ContextAwareRequest) {
    return parseTimeCommand(() =>
      this.sources.saveConnection(body, resolveIdempotencyKey(req), toUseCaseContext(req))
    );
  }

  @Post("clockify/test")
  @HttpCode(200)
  @Header("Cache-Control", "private, no-store")
  test(@Req() req: ContextAwareRequest) {
    return this.sources.test(toUseCaseContext(req));
  }

  @Get("clockify/users")
  @Header("Cache-Control", "private, no-store")
  users(@Req() req: ContextAwareRequest) {
    return this.sources.users(toUseCaseContext(req));
  }

  @Put("links/:staffId")
  @Header("Cache-Control", "private, no-store")
  link(@Param("staffId") staffId: string, @Body() body: unknown, @Req() req: ContextAwareRequest) {
    return parseTimeCommand(() =>
      this.sources.setLink(staffId, body, resolveIdempotencyKey(req), toUseCaseContext(req))
    );
  }

  @Post("clockify/sync")
  @HttpCode(200)
  @Header("Cache-Control", "private, no-store")
  sync(@Body() body: unknown, @Req() req: ContextAwareRequest) {
    return parseTimeCommand(() =>
      this.syncs.sync(body, resolveIdempotencyKey(req), toUseCaseContext(req))
    );
  }
}
