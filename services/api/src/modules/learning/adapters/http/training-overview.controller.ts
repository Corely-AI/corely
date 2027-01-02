import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
  UseInterceptors,
} from "@nestjs/common";
import type { Response } from "express";
import { resolveIdempotencyKey } from "../../../../shared/http/usecase-mappers";
import { PrivateResponseInterceptor } from "../../../../shared/http/private-response.interceptor";
import { toUseCaseContext, type ContextAwareRequest } from "../../../../shared/request-context";
import { AuthGuard } from "../../../identity/adapters/http/auth.guard";
import { TrainingOverviewUseCase } from "../../application/training-overview.usecase";

/** Thin HTTP adapter for the training overview, its export and re-attestation requests. */
@Controller("learning")
@UseGuards(AuthGuard)
@UseInterceptors(PrivateResponseInterceptor)
export class TrainingOverviewController {
  constructor(
    @Inject(TrainingOverviewUseCase) private readonly overviews: TrainingOverviewUseCase
  ) {}

  @Get("overview")
  overview(@Req() req: ContextAwareRequest) {
    return this.overviews.overview(toUseCaseContext(req));
  }

  @Get("overview/csv")
  async csv(@Query() query: unknown, @Req() req: ContextAwareRequest, @Res() res: Response) {
    const { fileName, csv } = await this.overviews.exportCsv(query, toUseCaseContext(req));
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
    res.send(csv);
  }

  @Get("overview/:pathId")
  path(@Param("pathId") pathId: string, @Req() req: ContextAwareRequest) {
    return this.overviews.path(pathId, toUseCaseContext(req));
  }

  @Post("paths/:pathId/steps/:stepId/reattestation")
  requestReattestation(
    @Param("pathId") pathId: string,
    @Param("stepId") stepId: string,
    @Body() body: unknown,
    @Req() req: ContextAwareRequest
  ) {
    return this.overviews.requestReattestation(
      pathId,
      stepId,
      body,
      resolveIdempotencyKey(req),
      toUseCaseContext(req)
    );
  }
}
