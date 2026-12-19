import { Controller, Get, Req, UseGuards } from "@nestjs/common";
import type { Request } from "express";
import { RbacGuard, RequireAnyPermission } from "@/modules/identity/adapters/http/rbac.guard";
import { AuthGuard } from "@/modules/identity/adapters/http/auth.guard";
import { buildUseCaseContext } from "../../../../shared/http/usecase-mappers";
import { PlatformMailCredentialsService } from "../../infrastructure/providers/platform-mail-credentials.service";

/** Tells the settings screen whether this tenant may use Corely's own email configuration. */
@Controller("integrations/platform-mail")
@UseGuards(AuthGuard, RbacGuard)
@RequireAnyPermission("settings.integrations.read", "settings.integrations.manage")
export class IntegrationsPlatformMailController {
  constructor(private readonly platformMail: PlatformMailCredentialsService) {}

  @Get()
  availability(@Req() req: Request) {
    return this.platformMail.availability(buildUseCaseContext(req).tenantId);
  }
}
