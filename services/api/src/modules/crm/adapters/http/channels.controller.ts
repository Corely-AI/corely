import { Controller, Get, UseGuards } from "@nestjs/common";
import { ChannelCatalogService } from "../../application/channel-catalog.service";
import { AuthGuard } from "@/modules/identity/adapters/http/auth.guard";
import { CliSessionGuard } from "../../../identity";
import { RbacGuard, RequirePermission } from "@/modules/identity/adapters/http/rbac.guard";
import { AllowSurfaces } from "@/shared/surface";

import { EntitlementGuard, RequireApp } from "../../../platform/public";

@AllowSurfaces("platform", "crm")
@Controller("crm/channels")
@UseGuards(CliSessionGuard, AuthGuard, RbacGuard, EntitlementGuard)
@RequireApp("crm")
export class ChannelsHttpController {
  constructor(private readonly channelCatalog: ChannelCatalogService) {}

  @Get()
  @RequirePermission("crm.deals.read")
  async list() {
    const channels = await this.channelCatalog.getChannels();
    return { channels };
  }
}
