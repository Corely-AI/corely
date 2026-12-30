import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  UseInterceptors,
} from "@nestjs/common";
import {
  CustomerChannelMessageInputSchema,
  CustomerChannelPageQuerySchema,
  CustomerThreadIdSchema,
  MOBILE_SUPPORT_ACCOUNT_HEADER,
} from "@corely/contracts";
import type { Request } from "express";
import type { ZodType } from "zod";
import { PrivateResponseInterceptor } from "../../../shared/http/private-response.interceptor";
import { CustomerChannelConversations } from "../application/support/customer-channel-conversations";
import { MobileSupportSessions } from "../application/support/mobile-support-sessions";

function parse<T>(schema: ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new BadRequestException("Check the mobile support request");
  return parsed.data;
}

function bearer(req: Request) {
  return /^Bearer (\S+)$/i.exec(req.get("authorization") ?? "")?.[1] ?? "";
}

@Controller("public/support-mobile/:integration")
@UseInterceptors(PrivateResponseInterceptor)
export class MobileSupportController {
  constructor(
    private readonly sessions: MobileSupportSessions,
    private readonly channels: CustomerChannelConversations
  ) {}

  @Post("session")
  @HttpCode(200)
  issue(@Param("integration") id: string, @Body() input: unknown, @Req() req: Request) {
    return this.sessions.issue(id, bearer(req), input);
  }

  @Post("revoke")
  @HttpCode(204)
  revoke(@Param("integration") id: string, @Body() input: unknown, @Req() req: Request) {
    return this.sessions.revoke(id, bearer(req), input);
  }

  @Delete("session")
  @HttpCode(204)
  logout(@Param("integration") id: string, @Req() req: Request) {
    return this.sessions.logout(id, bearer(req), req.get(MOBILE_SUPPORT_ACCOUNT_HEADER) ?? "");
  }

  @Get("status")
  async status(@Param("integration") id: string, @Req() req: Request) {
    const actor = await this.principal(id, req);
    return { accepting: await this.channels.available(actor) };
  }

  @Post("threads")
  @HttpCode(200)
  async start(@Param("integration") id: string, @Body() input: unknown, @Req() req: Request) {
    const actor = await this.principal(id, req);
    return this.channels.start(actor, parse(CustomerChannelMessageInputSchema, input));
  }

  @Get("threads")
  async list(@Param("integration") id: string, @Query() query: unknown, @Req() req: Request) {
    const actor = await this.principal(id, req);
    return this.channels.list(actor, parse(CustomerChannelPageQuerySchema, query));
  }

  @Get("threads/:thread")
  async read(
    @Param("integration") id: string,
    @Param("thread") thread: string,
    @Query() query: unknown,
    @Req() req: Request
  ) {
    const actor = await this.principal(id, req);
    return this.channels.read(
      actor,
      parse(CustomerThreadIdSchema, thread),
      parse(CustomerChannelPageQuerySchema, query)
    );
  }

  @Post("threads/:thread/messages")
  @HttpCode(200)
  async followUp(
    @Param("integration") id: string,
    @Param("thread") thread: string,
    @Body() input: unknown,
    @Req() req: Request
  ) {
    const actor = await this.principal(id, req);
    return this.channels.followUp(
      actor,
      parse(CustomerThreadIdSchema, thread),
      parse(CustomerChannelMessageInputSchema, input)
    );
  }

  @Get("threads/:thread/attachments/:attachment")
  async attachment(
    @Param("integration") id: string,
    @Param("thread") thread: string,
    @Param("attachment") attachment: string,
    @Req() req: Request
  ) {
    const actor = await this.principal(id, req);
    return this.channels.attachment(
      actor,
      parse(CustomerThreadIdSchema, thread),
      parse(CustomerThreadIdSchema, attachment)
    );
  }
  private principal(id: string, req: Request) {
    return this.sessions.principal(id, bearer(req), req.get(MOBILE_SUPPORT_ACCOUNT_HEADER) ?? "");
  }
}
