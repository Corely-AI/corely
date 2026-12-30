import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
  UseInterceptors,
} from "@nestjs/common";
import { z } from "zod";
import {
  CustomerChannelPageQuerySchema,
  CustomerChannelReviewReplySchema,
  CustomerThreadIdSchema,
} from "@corely/contracts";
import { AuthGuard } from "../../identity/adapters/http/auth.guard";
import { PrivateResponseInterceptor } from "../../../shared/http/private-response.interceptor";
import {
  toAuthenticatedWorkspaceContext,
  type ContextAwareRequest,
} from "../../../shared/request-context";
import { CustomerChannelConversations } from "../application/support/customer-channel-conversations";

const moderation = z
  .object({
    action: z.enum(["release", "dismiss"]),
    version: z.number().int().nonnegative(),
  })
  .strict();
function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new BadRequestException("Check the conversation request");
  return parsed.data;
}

@Controller("support/customers/tickets/:ticketId/channel")
@UseGuards(AuthGuard)
@UseInterceptors(PrivateResponseInterceptor)
export class CustomerSupportChannelController {
  constructor(private readonly channels: CustomerChannelConversations) {}

  @Get()
  list(
    @Param("ticketId") ticketId: string,
    @Query() query: unknown,
    @Req() req: ContextAwareRequest
  ) {
    return this.channels.operatorRead(
      parse(CustomerThreadIdSchema, ticketId),
      parse(CustomerChannelPageQuerySchema, query),
      toAuthenticatedWorkspaceContext(req)
    );
  }

  @Post("reply")
  reply(
    @Param("ticketId") ticketId: string,
    @Body() input: unknown,
    @Req() req: ContextAwareRequest
  ) {
    return this.channels.operatorReply(
      parse(CustomerThreadIdSchema, ticketId),
      parse(CustomerChannelReviewReplySchema, input),
      toAuthenticatedWorkspaceContext(req)
    );
  }

  @Post("messages/:messageId/review")
  async review(
    @Param("ticketId") ticketId: string,
    @Param("messageId") messageId: string,
    @Body() raw: unknown,
    @Req() req: ContextAwareRequest
  ) {
    const { action, version } = parse(moderation, raw);
    await this.channels.moderate(
      parse(CustomerThreadIdSchema, ticketId),
      parse(CustomerThreadIdSchema, messageId),
      action,
      version,
      toAuthenticatedWorkspaceContext(req)
    );
  }
}
