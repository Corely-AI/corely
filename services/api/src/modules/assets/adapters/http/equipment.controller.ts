import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Inject,
  Param,
  Patch,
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
import { EquipmentUseCase } from "../../application/equipment.usecase";

/** Thin HTTP adapter for the equipment register. */
@Controller("assets/equipment")
@UseGuards(AuthGuard)
@UseInterceptors(PrivateResponseInterceptor)
export class EquipmentController {
  constructor(@Inject(EquipmentUseCase) private readonly equipment: EquipmentUseCase) {}

  @Get()
  list(@Query() query: unknown, @Req() req: ContextAwareRequest) {
    return this.equipment.list(query, toUseCaseContext(req));
  }

  @Post()
  create(@Body() body: unknown, @Req() req: ContextAwareRequest) {
    return this.equipment.create(body, resolveIdempotencyKey(req), toUseCaseContext(req));
  }

  // Declared before `:equipmentId` so the literal path is not read as an id.
  @Get("lookup")
  lookup(@Query() query: unknown, @Req() req: ContextAwareRequest) {
    return this.equipment.lookup(query, toUseCaseContext(req));
  }

  @Get(":equipmentId")
  detail(@Param("equipmentId") id: string, @Req() req: ContextAwareRequest) {
    return this.equipment.detail(id, toUseCaseContext(req));
  }

  @Patch(":equipmentId")
  update(@Param("equipmentId") id: string, @Body() body: unknown, @Req() req: ContextAwareRequest) {
    return this.equipment.update(id, body, resolveIdempotencyKey(req), toUseCaseContext(req));
  }

  @Post(":equipmentId/archive")
  archive(
    @Param("equipmentId") id: string,
    @Body() body: unknown,
    @Req() req: ContextAwareRequest
  ) {
    return this.equipment.archive(id, body, resolveIdempotencyKey(req), toUseCaseContext(req));
  }

  @Post(":equipmentId/restore")
  restore(
    @Param("equipmentId") id: string,
    @Body() body: unknown,
    @Req() req: ContextAwareRequest
  ) {
    return this.equipment.restore(id, body, resolveIdempotencyKey(req), toUseCaseContext(req));
  }

  @Get(":equipmentId/history")
  history(@Param("equipmentId") id: string, @Req() req: ContextAwareRequest) {
    return this.equipment.history(id, toUseCaseContext(req));
  }

  @Post(":equipmentId/documents")
  uploadDocument(
    @Param("equipmentId") id: string,
    @Body() body: unknown,
    @Req() req: ContextAwareRequest
  ) {
    return this.equipment.uploadDocument(
      id,
      body,
      resolveIdempotencyKey(req),
      toUseCaseContext(req)
    );
  }

  @Get(":equipmentId/documents/:documentId")
  @Header("Cache-Control", "private, no-store")
  async downloadDocument(
    @Param("equipmentId") id: string,
    @Param("documentId") documentId: string,
    @Req() req: ContextAwareRequest,
    @Res() res: Response
  ) {
    const { bytes, file } = await this.equipment.downloadDocument(
      id,
      documentId,
      toUseCaseContext(req)
    );
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.attachment(file.filename);
    res.setHeader("Content-Type", "application/octet-stream");
    return res.send(bytes);
  }

  @Delete(":equipmentId/documents/:documentId")
  removeDocument(
    @Param("equipmentId") id: string,
    @Param("documentId") documentId: string,
    @Body() body: unknown,
    @Req() req: ContextAwareRequest
  ) {
    return this.equipment.removeDocument(
      id,
      documentId,
      body,
      resolveIdempotencyKey(req),
      toUseCaseContext(req)
    );
  }
}
