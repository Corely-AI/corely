import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  Post,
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
import { HiringUseCase } from "../../application/hiring.usecase";

@Controller("hiring")
@UseGuards(AuthGuard)
@UseInterceptors(PrivateResponseInterceptor)
export class HiringController {
  constructor(@Inject(HiringUseCase) private readonly hiring: HiringUseCase) {}
  @Get()
  list(@Req() req: ContextAwareRequest) {
    return this.hiring.list(toUseCaseContext(req));
  }
  @Post("commands")
  execute(@Req() req: ContextAwareRequest, @Body() body: unknown) {
    return this.hiring.execute(toUseCaseContext(req), resolveIdempotencyKey(req), body);
  }
  @Get("candidates/:id/documents/:documentId")
  async download(
    @Req() req: ContextAwareRequest,
    @Param("id") id: string,
    @Param("documentId") documentId: string,
    @Res() res: Response
  ) {
    const { filename, bytes } = await this.hiring.download(toUseCaseContext(req), id, documentId);
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    return res.attachment(filename).type("application/octet-stream").send(bytes);
  }
}
