import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
  UseInterceptors,
} from "@nestjs/common";
import { PrivateResponseInterceptor } from "../../../shared/http/private-response.interceptor";
import { toUseCaseContext, type ContextAwareRequest } from "../../../shared/request-context";
import { AuthGuard } from "../../identity/adapters/http/auth.guard";
import { SupportAttachmentsUseCase } from "../application/support/support-attachments.usecase";
import { SupportDeskUseCase } from "../application/support/support-desk.usecase";
import { SupportMessagesUseCase } from "../application/support/support-messages.usecase";
import { SupportTicketsUseCase } from "../application/support/support-tickets.usecase";

/**
 * Thin HTTP adapter for Corely Helpdesk. Authorization, entitlement and tenant/workspace
 * scoping are enforced by the use cases from the trusted request context.
 */
@Controller("support")
@UseGuards(AuthGuard)
@UseInterceptors(PrivateResponseInterceptor)
export class SupportTicketsController {
  constructor(
    @Inject(SupportTicketsUseCase) private readonly tickets: SupportTicketsUseCase,
    @Inject(SupportMessagesUseCase) private readonly messages: SupportMessagesUseCase,
    @Inject(SupportDeskUseCase) private readonly desk: SupportDeskUseCase,
    @Inject(SupportAttachmentsUseCase) private readonly attachments: SupportAttachmentsUseCase
  ) {}

  @Get("tickets")
  list(@Query() query: unknown, @Req() req: ContextAwareRequest) {
    return this.tickets.list(query, toUseCaseContext(req));
  }

  @Post("tickets")
  submit(@Body() body: unknown, @Req() req: ContextAwareRequest) {
    return this.tickets.submit(body, toUseCaseContext(req));
  }

  @Get("tickets/:ticketId")
  detail(@Param("ticketId") ticketId: string, @Req() req: ContextAwareRequest) {
    return this.tickets.detail(ticketId, toUseCaseContext(req));
  }

  @Post("tickets/:ticketId/commands")
  @HttpCode(200)
  command(
    @Param("ticketId") ticketId: string,
    @Body() body: unknown,
    @Req() req: ContextAwareRequest
  ) {
    return this.tickets.command(ticketId, body, toUseCaseContext(req));
  }

  @Post("tickets/:ticketId/messages")
  @HttpCode(200)
  post(
    @Param("ticketId") ticketId: string,
    @Body() body: unknown,
    @Req() req: ContextAwareRequest
  ) {
    return this.messages.post(ticketId, body, toUseCaseContext(req));
  }

  @Post("tickets/:ticketId/attachments")
  @HttpCode(200)
  attach(
    @Param("ticketId") ticketId: string,
    @Body() body: unknown,
    @Req() req: ContextAwareRequest
  ) {
    return this.attachments.add(ticketId, body, toUseCaseContext(req));
  }

  @Get("tickets/:ticketId/attachments/:attachmentId/download")
  download(
    @Param("ticketId") ticketId: string,
    @Param("attachmentId") attachmentId: string,
    @Req() req: ContextAwareRequest
  ) {
    return this.attachments.download(ticketId, attachmentId, toUseCaseContext(req));
  }

  @Post("tickets/:ticketId/links")
  @HttpCode(200)
  link(
    @Param("ticketId") ticketId: string,
    @Body() body: unknown,
    @Req() req: ContextAwareRequest
  ) {
    return this.desk.link(ticketId, body, false, toUseCaseContext(req));
  }

  @Delete("tickets/:ticketId/links/:kind/:id")
  unlink(
    @Param("ticketId") ticketId: string,
    @Param("kind") kind: string,
    @Param("id") id: string,
    @Req() req: ContextAwareRequest
  ) {
    return this.desk.link(ticketId, { kind, id }, true, toUseCaseContext(req));
  }

  @Delete("tickets/:ticketId/links/:linkId")
  unlinkReference(
    @Param("ticketId") ticketId: string,
    @Param("linkId") linkId: string,
    @Req() req: ContextAwareRequest
  ) {
    return this.desk.link(ticketId, linkId, true, toUseCaseContext(req));
  }

  @Get("settings")
  settings(@Req() req: ContextAwareRequest) {
    return this.desk.getSettings(toUseCaseContext(req));
  }

  @Put("settings")
  updateSettings(@Body() body: unknown, @Req() req: ContextAwareRequest) {
    return this.desk.updateSettings(body, toUseCaseContext(req));
  }

  @Get("report")
  report(@Query() query: unknown, @Req() req: ContextAwareRequest) {
    return this.desk.report(query, toUseCaseContext(req));
  }
}
