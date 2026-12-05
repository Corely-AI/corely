import { Body, Controller, Get, Header, Param, Post, Req, UseGuards } from "@nestjs/common";
import type { Request } from "express";
import { RecordVendorBillVatReviewInputSchema } from "@corely/contracts";
import { AuthGuard } from "@/modules/identity/adapters/http/auth.guard";
import { RbacGuard, RequirePermission } from "@/modules/identity/adapters/http/rbac.guard";
import { RequireWorkspaceCapability, WorkspaceCapabilityGuard } from "../../../platform";
import { VendorBillVatReviewService } from "../../application/vendor-bill-vat-review.service";
import { buildUseCaseContext } from "./http-mappers";

@Controller("purchasing/vendor-bills/:id/vietnam-vat-review")
@UseGuards(AuthGuard, WorkspaceCapabilityGuard, RbacGuard)
@RequireWorkspaceCapability("purchasing.purchaseOrders")
export class VendorBillVatReviewController {
  constructor(private readonly reviews: VendorBillVatReviewService) {}

  @Get()
  @Header("Cache-Control", "private, no-store")
  @RequirePermission("purchasing.read")
  get(@Param("id") id: string, @Req() req: Request) {
    return this.reviews.get(id, buildUseCaseContext(req));
  }

  @Post()
  @RequirePermission("purchasing.vat.review")
  record(@Param("id") id: string, @Body() body: unknown, @Req() req: Request) {
    return this.reviews.record(
      id,
      RecordVendorBillVatReviewInputSchema.parse(body),
      buildUseCaseContext(req)
    );
  }
}
