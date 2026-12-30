import {
  Body,
  Controller,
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
import { CustomerSupportAccessService } from "../application/support/customer-support-access.service";
import { CustomerSupportUseCase } from "../application/support/customer-support.usecase";

@Controller("support/customers")
@UseGuards(AuthGuard)
@UseInterceptors(PrivateResponseInterceptor)
export class CustomerSupportController {
  constructor(
    @Inject(CustomerSupportAccessService) private readonly access: CustomerSupportAccessService,
    @Inject(CustomerSupportUseCase) private readonly queue: CustomerSupportUseCase
  ) {}

  @Get("access")
  getAccess(@Req() req: ContextAwareRequest) {
    return this.access.access(toUseCaseContext(req));
  }

  @Get("settings")
  getSettings(@Req() req: ContextAwareRequest) {
    return this.access.settings(toUseCaseContext(req));
  }

  @Get("notification-health")
  notificationHealth(@Req() req: ContextAwareRequest) {
    return this.access.notificationHealth(toUseCaseContext(req));
  }

  @Put("settings")
  updateSettings(@Body() body: unknown, @Req() req: ContextAwareRequest) {
    return this.access.updateSettings(body, toUseCaseContext(req));
  }

  @Get("tickets")
  list(@Query() raw: unknown, @Req() req: ContextAwareRequest) {
    return this.queue.list(raw, toUseCaseContext(req));
  }

  @Post("tickets")
  log(@Body() body: unknown, @Req() req: ContextAwareRequest) {
    return this.queue.log(body, toUseCaseContext(req));
  }

  @Get("tickets/:ticketId")
  detail(@Param("ticketId") ticketId: string, @Req() req: ContextAwareRequest) {
    return this.queue.detail(ticketId, toUseCaseContext(req));
  }

  @Post("tickets/:ticketId/commands")
  @HttpCode(200)
  command(
    @Param("ticketId") ticketId: string,
    @Body() body: unknown,
    @Req() req: ContextAwareRequest
  ) {
    return this.queue.command(ticketId, body, toUseCaseContext(req));
  }

  @Post("tickets/:ticketId/notes")
  @HttpCode(200)
  note(
    @Param("ticketId") ticketId: string,
    @Body() body: unknown,
    @Req() req: ContextAwareRequest
  ) {
    return this.queue.addNote(ticketId, body, toUseCaseContext(req));
  }

  @Get("tickets/:ticketId/attachments/:attachmentId/download")
  download(
    @Param("ticketId") ticketId: string,
    @Param("attachmentId") attachmentId: string,
    @Req() req: ContextAwareRequest
  ) {
    return this.queue.download(ticketId, attachmentId, toUseCaseContext(req));
  }
}
