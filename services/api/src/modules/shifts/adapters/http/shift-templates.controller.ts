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
import { ShiftTemplatesUseCase } from "../../application/shift-templates.usecase";

/** Thin HTTP adapter for shift templates. */
@Controller("shifts/templates")
@UseGuards(AuthGuard)
@UseInterceptors(PrivateResponseInterceptor)
export class ShiftTemplatesController {
  constructor(@Inject(ShiftTemplatesUseCase) private readonly templates: ShiftTemplatesUseCase) {}

  @Get()
  list(@Query() query: unknown, @Req() req: ContextAwareRequest) {
    return this.templates.list(query, toUseCaseContext(req));
  }

  @Post()
  create(@Body() body: unknown, @Req() req: ContextAwareRequest) {
    return this.templates.create(body, resolveIdempotencyKey(req), toUseCaseContext(req));
  }

  @Get(":templateId")
  detail(@Param("templateId") templateId: string, @Req() req: ContextAwareRequest) {
    return this.templates.detail(templateId, toUseCaseContext(req));
  }

  @Patch(":templateId")
  update(
    @Param("templateId") templateId: string,
    @Body() body: unknown,
    @Req() req: ContextAwareRequest
  ) {
    return this.templates.update(
      templateId,
      body,
      resolveIdempotencyKey(req),
      toUseCaseContext(req)
    );
  }

  @Post(":templateId/archive")
  archive(
    @Param("templateId") templateId: string,
    @Body() body: unknown,
    @Req() req: ContextAwareRequest
  ) {
    return this.templates.archive(
      templateId,
      body,
      resolveIdempotencyKey(req),
      toUseCaseContext(req)
    );
  }
}
