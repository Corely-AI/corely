import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Req,
  UseGuards,
  UseInterceptors,
} from "@nestjs/common";
import {
  CreateSupportKnowledgeSchema,
  CustomerSupportTopicSchema,
  PublishSupportKnowledgeSchema,
} from "@corely/contracts";
import { PrivateResponseInterceptor } from "../../../shared/http/private-response.interceptor";
import { resolveIdempotencyKey } from "../../../shared/http/usecase-mappers";
import { toUseCaseContext, type ContextAwareRequest } from "../../../shared/request-context";
import { AuthGuard } from "../../identity/adapters/http/auth.guard";
import { CustomerSupportInsightsService } from "../application/support-email/customer-support-insights";

@Controller("support/customers/insights")
@UseGuards(AuthGuard)
@UseInterceptors(PrivateResponseInterceptor)
export class CustomerSupportInsightsController {
  constructor(private readonly insights: CustomerSupportInsightsService) {}

  @Get()
  list(@Req() req: ContextAwareRequest) {
    return this.insights.list(toUseCaseContext(req));
  }

  @Get("settings")
  settings(@Req() req: ContextAwareRequest) {
    return this.insights.settings(toUseCaseContext(req));
  }

  @Put("settings")
  updateSettings(@Body() input: unknown, @Req() req: ContextAwareRequest) {
    return this.insights.updateSettings(input, toUseCaseContext(req));
  }

  @Get("engineering/:topic")
  engineering(@Param("topic") topic: string, @Req() req: ContextAwareRequest) {
    const parsed = CustomerSupportTopicSchema.safeParse(topic);
    if (!parsed.success) {
      throw new BadRequestException("Select a recurring topic");
    }
    return this.insights.engineering(parsed.data, toUseCaseContext(req));
  }

  @Post("tickets/:ticketId/knowledge")
  createKnowledge(
    @Param("ticketId") ticketId: string,
    @Body() input: unknown,
    @Req() req: ContextAwareRequest
  ) {
    const parsed = CreateSupportKnowledgeSchema.safeParse(input);
    if (!parsed.success || ticketId.length > 160) {
      throw new BadRequestException("Select an approved support reply");
    }
    return this.insights.createKnowledge(
      ticketId,
      parsed.data.reviewRevision,
      toUseCaseContext(req)
    );
  }

  @Post("knowledge/:id/publish")
  publishKnowledge(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() input: unknown,
    @Req() req: ContextAwareRequest
  ) {
    const parsed = PublishSupportKnowledgeSchema.safeParse(input);
    if (!parsed.success) {
      throw new BadRequestException("Confirm publication to the workspace Knowledge audience");
    }
    return this.insights.publishKnowledge(
      id,
      parsed.data.revision,
      resolveIdempotencyKey(req),
      toUseCaseContext(req)
    );
  }
}
