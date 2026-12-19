import { Body, Controller, Get, Post, Query, Req, UseGuards } from "@nestjs/common";
import type { Request } from "express";
import {
  CrmSearchQuerySchema,
  ResolveCrmNavigationSchema,
  MutateCrmFavoriteSchema,
  ReorderCrmFavoritesSchema,
} from "@corely/contracts";
import { AuthGuard } from "../../../identity/adapters/http/auth.guard";
import { CliSessionGuard } from "../../../identity";
import { RbacGuard, RequirePermission } from "../../../identity/adapters/http/rbac.guard";
import { EntitlementGuard, RequireApp } from "../../../platform/public";
import { AllowSurfaces } from "../../../../shared/surface";
import { buildUseCaseContext } from "../../../../shared/http/usecase-mappers";
import { CrmSearchService } from "../../application/services/crm-search.service";
import { CrmNavigationService } from "../../application/services/crm-navigation.service";
import { CrmFavoritesService } from "../../application/services/crm-favorites.service";
@AllowSurfaces("platform", "crm")
@Controller("crm/search")
@UseGuards(CliSessionGuard, AuthGuard, RbacGuard, EntitlementGuard)
@RequireApp("crm")
@RequirePermission("crm.deals.read")
export class CrmSearchController {
  constructor(
    private readonly search: CrmSearchService,
    private readonly navigation: CrmNavigationService
  ) {}
  @Get()
  find(@Query() query: Record<string, unknown>, @Req() req: Request) {
    return this.search.search(CrmSearchQuerySchema.parse(query), buildUseCaseContext(req));
  }
  @Post("resolve")
  async resolve(@Body() body: unknown, @Req() req: Request) {
    return (
      await this.navigation.resolve(
        ResolveCrmNavigationSchema.parse(body).target,
        buildUseCaseContext(req)
      )
    ).hit;
  }
}
@AllowSurfaces("platform", "crm")
@Controller("crm/favorites")
@UseGuards(CliSessionGuard, AuthGuard, RbacGuard, EntitlementGuard)
@RequireApp("crm")
@RequirePermission("crm.deals.read")
export class CrmFavoritesController {
  constructor(private readonly favorites: CrmFavoritesService) {}
  @Get()
  list(@Req() req: Request) {
    return this.favorites.list(buildUseCaseContext(req));
  }
  @Post("add")
  add(@Body() body: unknown, @Req() req: Request) {
    return this.favorites.mutate(
      "add",
      MutateCrmFavoriteSchema.parse(body),
      buildUseCaseContext(req)
    );
  }
  @Post("remove")
  remove(@Body() body: unknown, @Req() req: Request) {
    return this.favorites.mutate(
      "remove",
      MutateCrmFavoriteSchema.parse(body),
      buildUseCaseContext(req)
    );
  }
  @Post("reorder")
  reorder(@Body() body: unknown, @Req() req: Request) {
    return this.favorites.reorder(ReorderCrmFavoritesSchema.parse(body), buildUseCaseContext(req));
  }
}
