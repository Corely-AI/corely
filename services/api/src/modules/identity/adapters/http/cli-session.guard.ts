import {
  BadRequestException,
  Injectable,
  type CanActivate,
  type ExecutionContext,
} from "@nestjs/common";
import {
  HEADER_TENANT_ID,
  HEADER_WORKSPACE_ID,
  type ContextAwareRequest,
} from "../../../../shared/request-context";
import { SsoSessionService } from "../../application/services/sso-session.service";
import { SsoHttpSecurity } from "./sso-http-security";
import { setSsoSessionPrincipal } from "./sso-session-principal";

/** Opt-in for resource controllers. AuthGuard and resource authorization still run. */
@Injectable()
export class CliSessionGuard implements CanActivate {
  constructor(
    private readonly sessions: SsoSessionService,
    private readonly security: SsoHttpSecurity
  ) {}

  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<ContextAwareRequest>();
    const handle = /^Bearer ([A-Za-z0-9_-]{43})$/i.exec(request.headers.authorization ?? "")?.[1];
    if (!handle) {
      return true;
    }

    this.security.origin(request, true);
    const tenantId = request.headers[HEADER_TENANT_ID];
    const workspaceId = request.headers[HEADER_WORKSPACE_ID];
    if (
      typeof tenantId !== "string" ||
      !tenantId.trim() ||
      typeof workspaceId !== "string" ||
      !workspaceId.trim() ||
      request.publicContext
    ) {
      throw new BadRequestException("Select an explicit tenant and workspace for CLI access");
    }
    const userId = await this.sessions.authenticateCli(handle);
    setSsoSessionPrincipal(request, await this.sessions.principal(userId, tenantId, workspaceId));
    return true;
  }
}
