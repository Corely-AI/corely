import {
  BadRequestException,
  Body,
  Catch,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  HttpException,
  Inject,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseFilters,
  UseGuards,
  type ArgumentsHost,
  type ExceptionFilter,
} from "@nestjs/common";
import {
  RemoteMcpConnectionIdSchema,
  RemoteMcpConsentDecisionSchema,
  RemoteMcpConsentRequestSchema,
} from "@corely/contracts";
import type { Request, Response } from "express";
import { z } from "zod";
import {
  resolveRequestContext,
  type ContextAwareRequest,
} from "../../../../shared/request-context";
import { RemoteMcpIdentity } from "../../application/services/remote-mcp-identity";
import {
  REMOTE_MCP_CONNECTION_PATH,
  REMOTE_MCP_ISSUER_METADATA,
  REMOTE_MCP_ISSUER_PATH,
  REMOTE_MCP_RESOURCE_METADATA,
  RemoteMcpRegistration,
} from "../../application/services/remote-mcp-registration";
import { AuthGuard } from "./auth.guard";

@Catch()
export class RemoteMcpProtocolFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    const status = exception instanceof HttpException ? exception.getStatus() : 503;
    const response = exception instanceof HttpException ? exception.getResponse() : undefined;
    const error = z.object({ error: z.string() }).safeParse(response);
    res.status(status).json({
      error:
        status >= 500
          ? "temporarily_unavailable"
          : error.success
            ? error.data.error
            : "invalid_request",
    });
  }
}

@Controller()
@UseFilters(RemoteMcpProtocolFilter)
export class RemoteMcpOAuthController {
  constructor(
    @Inject(RemoteMcpRegistration) private readonly registrations: RemoteMcpRegistration,
    @Inject(RemoteMcpIdentity) private readonly identity: RemoteMcpIdentity
  ) {}

  @Get(REMOTE_MCP_RESOURCE_METADATA)
  resourceMetadata() {
    return this.registrations.resourceMetadata();
  }

  @Get(REMOTE_MCP_ISSUER_METADATA)
  issuerMetadata() {
    return this.registrations.issuerMetadata();
  }

  @Get(`${REMOTE_MCP_ISSUER_PATH}/authorize`)
  authorize(@Query() query: unknown, @Res() res: Response) {
    res.redirect(302, this.identity.startAuthorization(query));
  }

  @Post(`${REMOTE_MCP_ISSUER_PATH}/token`)
  @HttpCode(200)
  token(@Req() req: Request, @Body() body: unknown) {
    this.registrations.assertEnabled();
    if (!req.is("application/x-www-form-urlencoded") || req.headers.authorization) {
      throw new BadRequestException({ error: "invalid_request" });
    }
    return this.identity.exchange(body);
  }
}

@Catch()
export class RemoteMcpConnectionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    const status = exception instanceof HttpException ? exception.getStatus() : 503;
    res.status(status).json({ message: "The MCP connection request could not be completed." });
  }
}

@Controller(REMOTE_MCP_CONNECTION_PATH)
@UseFilters(RemoteMcpConnectionFilter)
@UseGuards(AuthGuard)
export class RemoteMcpConnectionsController {
  constructor(
    @Inject(RemoteMcpRegistration) private readonly registrations: RemoteMcpRegistration,
    @Inject(RemoteMcpIdentity) private readonly identity: RemoteMcpIdentity
  ) {}

  @Get()
  list(@Req() req: ContextAwareRequest) {
    if (!this.identity.enabled()) {
      return { enabled: false, connections: [] };
    }
    return this.identity.connections(this.actor(req));
  }

  @Post("preview")
  @HttpCode(200)
  preview(@Req() req: ContextAwareRequest, @Body() body: unknown) {
    const actor = this.actor(req, true);
    return this.identity.prepareConsent(actor, parse(RemoteMcpConsentRequestSchema, body).request);
  }

  @Post("decide")
  @HttpCode(200)
  decide(@Req() req: ContextAwareRequest, @Body() body: unknown) {
    const actor = this.actor(req, true);
    const { approval, decision } = parse(RemoteMcpConsentDecisionSchema, body);
    return this.identity.decide(actor, approval, decision);
  }

  @Delete(":grantId")
  @HttpCode(204)
  revoke(@Req() req: ContextAwareRequest, @Param("grantId") grantId: string) {
    const actor = this.actor(req, true);
    return this.identity.revoke(actor, parse(RemoteMcpConnectionIdSchema, grantId));
  }

  private actor(req: ContextAwareRequest, mutation = false) {
    this.registrations.assertEnabled();
    if (
      (mutation || req.headers.origin !== undefined) &&
      req.headers.origin !== this.registrations.backofficeOrigin
    ) {
      throw new ForbiddenException();
    }
    const { userId, tenantId, workspaceId, tenantAdminRoleId, surfaceId } =
      resolveRequestContext(req);
    if (!userId || !tenantId || !workspaceId || tenantAdminRoleId || surfaceId !== "platform") {
      throw new ForbiddenException();
    }
    return { userId, tenantId, workspaceId };
  }
}

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new BadRequestException();
  }
  return parsed.data;
}
