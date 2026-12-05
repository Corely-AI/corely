import { Body, Controller, Get, Post, Query, Req, UseGuards } from "@nestjs/common";
import {
  localDateSchema,
  VIETNAMESE_VAT_PILOT_START,
  VietnameseVatProfileSetupInputSchema,
} from "@corely/contracts";
import type { Request } from "express";
import { AuthGuard } from "../identity/adapters/http/auth.guard";
import { RequirePermission, RbacGuard } from "../identity/adapters/http/rbac.guard";
import { EntitlementGuard, RequireApp } from "../platform/public";
import { AllowSurfaces } from "../../shared/surface";
import { VietnameseVatProfilesService } from "./application/services/vietnamese-vat-profiles.service";
import { buildTaxUseCaseContext } from "./tax-http.utils";
import { ValidationError } from "@corely/kernel";

@Controller()
@UseGuards(AuthGuard, RbacGuard)
export class VietnameseVatController {
  constructor(private readonly profiles: VietnameseVatProfilesService) {}

  @Get("invoices/vietnam-vat/profile")
  @AllowSurfaces("platform", "app")
  @UseGuards(EntitlementGuard)
  @RequireApp("invoices")
  @RequirePermission("sales.invoices.manage")
  async getProfile(@Query("at") date: string, @Req() request: Request) {
    const ctx = buildTaxUseCaseContext(request);
    const taxDate = localDateSchema.safeParse(date);
    if (!taxDate.success) {
      throw new ValidationError("Select the VAT tax date to retrieve reviewed classifications.");
    }
    const at = new Date(`${taxDate.data}T00:00:00+07:00`);
    const stored = await this.profiles.getProfile(ctx.tenantId, ctx.workspaceId, at);
    return { profile: stored?.profile ?? null };
  }

  @Get("tax/vietnam-vat/profile")
  @AllowSurfaces("platform")
  @UseGuards(EntitlementGuard)
  @RequireApp("accounting")
  @RequirePermission("accounting.setup.manage")
  async getSetupProfile(@Req() request: Request) {
    const ctx = buildTaxUseCaseContext(request);
    const at = new Date(`${VIETNAMESE_VAT_PILOT_START}T00:00:00+07:00`);
    const stored = await this.profiles.getProfile(ctx.tenantId, ctx.workspaceId, at);
    return { profile: stored?.profile ?? null };
  }

  @Post("tax/vietnam-vat/profile")
  @AllowSurfaces("platform")
  @UseGuards(EntitlementGuard)
  @RequireApp("accounting")
  @RequirePermission("accounting.setup.manage")
  async configure(@Body() body: unknown, @Req() request: Request) {
    const ctx = buildTaxUseCaseContext(request);
    const stored = await this.profiles.configure(
      ctx.tenantId,
      ctx.workspaceId,
      ctx.userId,
      VietnameseVatProfileSetupInputSchema.parse(body),
      ctx.idempotencyKey
    );
    return { profile: stored.profile };
  }
}
