import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from "@nestjs/common";
import type { Response } from "express";
import { AuthGuard } from "../../../identity/adapters/http/auth.guard";
import { toUseCaseContext, type ContextAwareRequest } from "../../../../shared/request-context";
import { resolveIdempotencyKey } from "../../../../shared/http/usecase-mappers";
import { TimePeriodsUseCase } from "../../application/time-periods.usecase";
import { TimeExportsUseCase } from "../../application/time-exports.usecase";
import { parseTimeCommand } from "./parse-time-command";

/** Period review (TIME-03) and exports. Every use case enforces its own permission. */
@Controller("time")
@UseGuards(AuthGuard)
export class TimePeriodsController {
  constructor(
    @Inject(TimePeriodsUseCase) private readonly periods: TimePeriodsUseCase,
    @Inject(TimeExportsUseCase) private readonly exports: TimeExportsUseCase
  ) {}

  @Get("me/period")
  @Header("Cache-Control", "private, no-store")
  myPeriod(@Query() query: Record<string, unknown>, @Req() req: ContextAwareRequest) {
    return parseTimeCommand(() => this.periods.myPeriod(query, toUseCaseContext(req)));
  }

  @Get("periods")
  @Header("Cache-Control", "private, no-store")
  list(@Query() query: Record<string, unknown>, @Req() req: ContextAwareRequest) {
    return parseTimeCommand(() => this.periods.list(query, toUseCaseContext(req)));
  }

  @Get("periods/:staffId/:month")
  @Header("Cache-Control", "private, no-store")
  period(
    @Param("staffId") staffId: string,
    @Param("month") month: string,
    @Req() req: ContextAwareRequest
  ) {
    return parseTimeCommand(() => this.periods.staffPeriod(staffId, month, toUseCaseContext(req)));
  }

  @Post("periods/:staffId/:month/approve")
  @HttpCode(200)
  @Header("Cache-Control", "private, no-store")
  approve(
    @Param("staffId") staffId: string,
    @Param("month") month: string,
    @Body() body: unknown,
    @Req() req: ContextAwareRequest
  ) {
    return parseTimeCommand(() =>
      this.periods.approve(staffId, month, body, resolveIdempotencyKey(req), toUseCaseContext(req))
    );
  }

  @Post("periods/:staffId/:month/return")
  @HttpCode(200)
  @Header("Cache-Control", "private, no-store")
  returnPeriod(
    @Param("staffId") staffId: string,
    @Param("month") month: string,
    @Body() body: unknown,
    @Req() req: ContextAwareRequest
  ) {
    return parseTimeCommand(() =>
      this.periods.return(staffId, month, body, resolveIdempotencyKey(req), toUseCaseContext(req))
    );
  }

  @Get("exports")
  @Header("Cache-Control", "private, no-store")
  exportsOverview(@Query() query: Record<string, unknown>, @Req() req: ContextAwareRequest) {
    return parseTimeCommand(() => this.exports.overview(query, toUseCaseContext(req)));
  }

  @Post("exports")
  @Header("Cache-Control", "private, no-store")
  createExport(@Body() body: unknown, @Req() req: ContextAwareRequest) {
    return parseTimeCommand(() =>
      this.exports.create(body, resolveIdempotencyKey(req), toUseCaseContext(req))
    );
  }

  @Get("exports/:batchId/csv")
  async download(
    @Param("batchId") batchId: string,
    @Req() req: ContextAwareRequest,
    @Res() res: Response
  ) {
    const { fileName, csv } = await this.exports.download(batchId, toUseCaseContext(req));
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
    res.send(csv);
  }
}
