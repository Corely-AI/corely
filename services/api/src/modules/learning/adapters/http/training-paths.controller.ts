import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  Patch,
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
import { TrainingPathsUseCase } from "../../application/training-paths.usecase";

/** Thin HTTP adapter for training paths. */
@Controller("learning")
@UseGuards(AuthGuard)
@UseInterceptors(PrivateResponseInterceptor)
export class TrainingPathsController {
  constructor(@Inject(TrainingPathsUseCase) private readonly paths: TrainingPathsUseCase) {}

  @Get("paths")
  list(@Query() query: unknown, @Req() req: ContextAwareRequest) {
    return this.paths.list(query, toUseCaseContext(req));
  }

  @Post("paths")
  create(@Body() body: unknown, @Req() req: ContextAwareRequest) {
    return this.paths.create(body, resolveIdempotencyKey(req), toUseCaseContext(req));
  }

  @Get("procedure-options")
  procedureOptions(@Query() query: unknown, @Req() req: ContextAwareRequest) {
    return this.paths.procedureOptions(query, toUseCaseContext(req));
  }

  @Get("staff-options")
  staffOptions(@Req() req: ContextAwareRequest) {
    return this.paths.staffOptions(toUseCaseContext(req));
  }

  @Get("paths/:pathId")
  detail(@Param("pathId") id: string, @Req() req: ContextAwareRequest) {
    return this.paths.detail(id, toUseCaseContext(req));
  }

  @Patch("paths/:pathId")
  update(@Param("pathId") id: string, @Body() body: unknown, @Req() req: ContextAwareRequest) {
    return this.paths.update(id, body, resolveIdempotencyKey(req), toUseCaseContext(req));
  }

  @Post("paths/:pathId/publish")
  publish(@Param("pathId") id: string, @Body() body: unknown, @Req() req: ContextAwareRequest) {
    return this.paths.publish(id, body, resolveIdempotencyKey(req), toUseCaseContext(req));
  }

  @Post("paths/:pathId/reviewer")
  setReviewer(@Param("pathId") id: string, @Body() body: unknown, @Req() req: ContextAwareRequest) {
    return this.paths.setReviewer(id, body, resolveIdempotencyKey(req), toUseCaseContext(req));
  }

  @Post("paths/:pathId/archive")
  archive(@Param("pathId") id: string, @Body() body: unknown, @Req() req: ContextAwareRequest) {
    return this.paths.archive(id, body, resolveIdempotencyKey(req), toUseCaseContext(req));
  }
}
