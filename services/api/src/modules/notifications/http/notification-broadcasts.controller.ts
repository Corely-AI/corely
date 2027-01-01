import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from "@nestjs/common";
import type { Request } from "express";
import {
  ListNotificationBroadcastsRequestSchema,
  NOTIFICATION_BROADCAST_PERMISSION,
  ReviewNotificationBroadcastRequestSchema,
} from "@corely/contracts";
import { buildUseCaseContext } from "../../../shared/http/usecase-mappers";
import { AuthGuard } from "@/modules/identity/adapters/http/auth.guard";
import { RbacGuard, RequirePermission } from "@/modules/identity/adapters/http/rbac.guard";
import { NotificationBroadcastUseCase } from "../application/use-cases/notification-broadcast.usecase";

@Controller("notifications/broadcasts")
@UseGuards(AuthGuard, RbacGuard)
@RequirePermission(NOTIFICATION_BROADCAST_PERMISSION)
export class NotificationBroadcastsController {
  constructor(private readonly broadcasts: NotificationBroadcastUseCase) {}

  @Get()
  list(@Query() query: unknown, @Req() req: Request) {
    return this.broadcasts.list(
      ListNotificationBroadcastsRequestSchema.parse(query),
      buildUseCaseContext(req)
    );
  }

  @Post("review")
  review(@Body() body: unknown, @Req() req: Request) {
    return this.broadcasts.review(
      ReviewNotificationBroadcastRequestSchema.parse(body),
      buildUseCaseContext(req)
    );
  }

  @Post(":id/send")
  @HttpCode(200)
  send(@Param("id") id: string, @Req() req: Request) {
    return this.broadcasts.send(id, buildUseCaseContext(req));
  }
}
