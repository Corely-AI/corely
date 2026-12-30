import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
  Req,
  UnauthorizedException,
  UseFilters,
} from "@nestjs/common";
import {
  CliAgentIdSchema,
  CliGrantScopeSchema,
  CliScheduledSupportCredentialRequestSchema,
  CliScheduledSupportGrantInputSchema,
  CliScheduledSupportOperationSchema,
  CliScheduledSupportRenewInputSchema,
  CliScheduledSupportRunSchema,
  SsoHandleSchema,
} from "@corely/contracts";
import type { Request } from "express";
import { z } from "zod";
import { CliAgentOperationError } from "../../application/services/cli-agent-operations";
import { CliScheduledSupportService } from "../../application/services/cli-scheduled-support.service";
import { SsoSessionService } from "../../application/services/sso-session.service";
import { SsoExceptionFilter } from "./sso-exception.filter";
import { SsoHttpSecurity } from "./sso-http-security";

const runSchema = CliGrantScopeSchema.extend({ runId: CliScheduledSupportRunSchema });
const operationRequestSchema = runSchema.extend({ input: z.record(z.unknown()) });

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new CliAgentOperationError("Invalid scheduled support request or operation.", 400);
  }
  return parsed.data;
}

function bearer(req: Request) {
  return /^Bearer (\S+)$/i.exec(req.headers.authorization ?? "")?.[1] ?? "";
}

function credential(req: Request, kind: "bootstrap" | "execution") {
  const pattern =
    kind === "bootstrap"
      ? /^corely-support-agent\.([a-f0-9-]{36})\.([A-Za-z0-9_-]{43})$/
      : /^corely-support-run\.([a-f0-9-]{36})\.([A-Za-z0-9_-]{43})$/;
  const match = pattern.exec(bearer(req));
  if (!match || !CliAgentIdSchema.safeParse(match[1]).success) {
    throw new UnauthorizedException();
  }
  return { agentId: match[1], secret: match[2] };
}

@Controller("sso/cli/scheduled-support")
@UseFilters(SsoExceptionFilter)
export class CliScheduledSupportController {
  constructor(
    @Inject(CliScheduledSupportService) private readonly support: CliScheduledSupportService,
    @Inject(SsoSessionService) private readonly sessions: SsoSessionService,
    @Inject(SsoHttpSecurity) private readonly security: SsoHttpSecurity
  ) {}

  @Post("grants")
  async create(@Req() req: Request, @Body() body: unknown) {
    return this.support.create(
      await this.manager(req),
      parse(CliScheduledSupportGrantInputSchema, body)
    );
  }

  @Get("grants")
  async list(@Req() req: Request, @Query() query: unknown) {
    return this.support.list(await this.manager(req), parse(CliGrantScopeSchema, query));
  }

  @Post("grants/:agentId/renew")
  @HttpCode(200)
  async renew(@Req() req: Request, @Param("agentId") agentId: string, @Body() body: unknown) {
    const userId = await this.manager(req);
    const { durationDays, ...scope } = parse(CliScheduledSupportRenewInputSchema, body);
    return this.support.renew(userId, scope, parse(CliAgentIdSchema, agentId), durationDays);
  }

  @Post("grants/:agentId/revoke")
  @HttpCode(200)
  async revoke(@Req() req: Request, @Param("agentId") agentId: string, @Body() body: unknown) {
    return this.support.revoke(
      await this.manager(req),
      parse(CliGrantScopeSchema, body),
      parse(CliAgentIdSchema, agentId)
    );
  }

  @Post("credentials")
  issue(@Req() req: Request, @Body() body: unknown) {
    this.security.origin(req, true);
    return this.support.issueCredential(
      parse(CliScheduledSupportCredentialRequestSchema, body),
      credential(req, "bootstrap")
    );
  }

  @Get("capabilities")
  capabilities(@Req() req: Request, @Query() query: unknown) {
    this.security.origin(req, true);
    return this.support.run(
      { ...parse(runSchema, query), action: "capabilities" },
      credential(req, "execution")
    );
  }

  @Post("operations/:operation")
  @HttpCode(200)
  execute(@Req() req: Request, @Param("operation") operation: string, @Body() body: unknown) {
    this.security.origin(req, true);
    const access = credential(req, "execution");
    const { input, ...scope } = parse(operationRequestSchema, body);
    const action = parse(CliScheduledSupportOperationSchema, operation);
    return this.support.run({ ...scope, action }, access, input);
  }

  private manager(req: Request) {
    this.security.origin(req, true);
    const token = SsoHandleSchema.safeParse(bearer(req));
    if (!token.success) {
      throw new UnauthorizedException();
    }
    return this.sessions.authenticateCli(token.data);
  }
}
