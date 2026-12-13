import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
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
import { CustodyUseCase } from "../../application/custody.usecase";

/** Thin HTTP adapter for equipment custody. Registered before the equipment controller. */
@Controller("assets")
@UseGuards(AuthGuard)
@UseInterceptors(PrivateResponseInterceptor)
export class CustodyController {
  constructor(@Inject(CustodyUseCase) private readonly custody: CustodyUseCase) {}

  @Get("custody")
  list(@Query() query: unknown, @Req() req: ContextAwareRequest) {
    return this.custody.list(query, toUseCaseContext(req));
  }

  @Get("custody/mine")
  mine(@Req() req: ContextAwareRequest) {
    return this.custody.mine(toUseCaseContext(req));
  }

  @Get("custody/staff-options")
  staffOptions(@Req() req: ContextAwareRequest) {
    return this.custody.staffOptions(toUseCaseContext(req));
  }

  @Get("equipment/:equipmentId/custody")
  forEquipment(@Param("equipmentId") id: string, @Req() req: ContextAwareRequest) {
    return this.custody.forEquipment(id, toUseCaseContext(req));
  }

  @Post("equipment/:equipmentId/custody")
  assign(@Param("equipmentId") id: string, @Body() body: unknown, @Req() req: ContextAwareRequest) {
    return this.custody.assign(id, body, resolveIdempotencyKey(req), toUseCaseContext(req));
  }

  @Post("equipment/:equipmentId/custody/:assignmentId/handover")
  handover(
    @Param("equipmentId") id: string,
    @Param("assignmentId") assignmentId: string,
    @Body() body: unknown,
    @Req() req: ContextAwareRequest
  ) {
    return this.custody.handover(
      id,
      assignmentId,
      body,
      resolveIdempotencyKey(req),
      toUseCaseContext(req)
    );
  }

  @Post("equipment/:equipmentId/custody/:assignmentId/return")
  returnItem(
    @Param("equipmentId") id: string,
    @Param("assignmentId") assignmentId: string,
    @Body() body: unknown,
    @Req() req: ContextAwareRequest
  ) {
    return this.custody.returnItem(
      id,
      assignmentId,
      body,
      resolveIdempotencyKey(req),
      toUseCaseContext(req)
    );
  }

  @Post("equipment/:equipmentId/custody/:assignmentId/acknowledge")
  acknowledge(
    @Param("equipmentId") id: string,
    @Param("assignmentId") assignmentId: string,
    @Body() body: unknown,
    @Req() req: ContextAwareRequest
  ) {
    return this.custody.acknowledge(
      id,
      assignmentId,
      body,
      resolveIdempotencyKey(req),
      toUseCaseContext(req)
    );
  }
}
