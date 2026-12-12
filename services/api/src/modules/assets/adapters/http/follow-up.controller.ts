import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  Post,
  Put,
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
import { EquipmentFollowUpUseCase } from "../../application/follow-up.usecase";
import { PurchaseReferenceUseCase } from "../../application/purchase-reference.usecase";

/** Due returns and warranties, reminders, the return checklist and the optional bill link. */
@Controller("assets")
@UseGuards(AuthGuard)
@UseInterceptors(PrivateResponseInterceptor)
export class EquipmentFollowUpController {
  constructor(
    @Inject(EquipmentFollowUpUseCase) private readonly followUps: EquipmentFollowUpUseCase,
    @Inject(PurchaseReferenceUseCase) private readonly purchases: PurchaseReferenceUseCase
  ) {}

  @Get("follow-ups")
  list(@Query() query: unknown, @Req() req: ContextAwareRequest) {
    return this.followUps.list(query, toUseCaseContext(req));
  }

  @Get("follow-ups/csv")
  async csv(@Query() query: unknown, @Req() req: ContextAwareRequest, @Res() res: Response) {
    const { fileName, csv } = await this.followUps.exportCsv(query, toUseCaseContext(req));
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
    res.send(csv);
  }

  @Post("equipment/:equipmentId/reminders")
  remind(@Param("equipmentId") id: string, @Body() body: unknown, @Req() req: ContextAwareRequest) {
    return this.followUps.remind(id, body, resolveIdempotencyKey(req), toUseCaseContext(req));
  }

  @Post("equipment/:equipmentId/reminders/cancel")
  cancel(@Param("equipmentId") id: string, @Body() body: unknown, @Req() req: ContextAwareRequest) {
    return this.followUps.cancel(id, body, resolveIdempotencyKey(req), toUseCaseContext(req));
  }

  @Get("equipment/:equipmentId/return-checklist")
  checklist(@Param("equipmentId") id: string, @Req() req: ContextAwareRequest) {
    return this.followUps.returnChecklist(id, toUseCaseContext(req));
  }

  @Get("equipment/:equipmentId/purchase-reference")
  purchase(@Param("equipmentId") id: string, @Req() req: ContextAwareRequest) {
    return this.purchases.get(id, toUseCaseContext(req));
  }

  @Put("equipment/:equipmentId/purchase-reference")
  setPurchase(
    @Param("equipmentId") id: string,
    @Body() body: unknown,
    @Req() req: ContextAwareRequest
  ) {
    return this.purchases.set(id, body, resolveIdempotencyKey(req), toUseCaseContext(req));
  }
}
