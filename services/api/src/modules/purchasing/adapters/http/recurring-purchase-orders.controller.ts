import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from "@nestjs/common";
import {
  ChangePurchaseOrderScheduleSchema,
  SavePurchaseOrderScheduleSchema,
} from "@corely/contracts";
import { AuthGuard } from "@/modules/identity/adapters/http/auth.guard";
import { RbacGuard, RequirePermission } from "@/modules/identity/adapters/http/rbac.guard";
import {
  EntitlementGuard,
  RequireApp,
  RequireWorkspaceCapability,
  WorkspaceCapabilityGuard,
} from "../../../platform";
import { AuthorizeWorkspaceUseCase } from "../../../workspaces/public";
import {
  toAuthenticatedWorkspaceContext,
  type ContextAwareRequest,
} from "../../../../shared/request-context";
import { RecurringPurchaseOrders } from "../../application/recurring-purchase-orders";

@Controller("purchasing/purchase-order-schedules")
@UseGuards(AuthGuard, WorkspaceCapabilityGuard, RbacGuard, EntitlementGuard)
@RequireApp("purchasing")
@RequireWorkspaceCapability("purchasing.purchaseOrders")
export class RecurringPurchaseOrdersController {
  constructor(
    private readonly recurring: RecurringPurchaseOrders,
    private readonly authorizeWorkspace: AuthorizeWorkspaceUseCase
  ) {}

  @Get()
  @Header("Cache-Control", "private, no-store")
  @RequirePermission("purchasing.read")
  async list(@Req() req: ContextAwareRequest) {
    return { schedules: await this.recurring.list(await this.authorize(req)) };
  }

  @Get("recipient")
  @Header("Cache-Control", "private, no-store")
  @RequirePermission("purchasing.write")
  async preview(@Req() req: ContextAwareRequest, @Query("supplierId") supplierId: string) {
    const actor = await this.authorize(req);
    if (typeof supplierId !== "string" || !supplierId || supplierId.length > 150) {
      throw new BadRequestException("Choose a supplier.");
    }
    return this.recurring.preview(actor, supplierId);
  }

  @Post()
  @RequirePermission("purchasing.write")
  async create(@Req() req: ContextAwareRequest, @Body() body: unknown) {
    const actor = await this.authorize(req);
    const input = SavePurchaseOrderScheduleSchema.safeParse(body);
    if (!input.success || input.data.expectedVersion !== undefined) {
      throw new BadRequestException("Check the schedule settings.");
    }
    return this.recurring.save(actor, null, input.data);
  }

  @Put(":id")
  @RequirePermission("purchasing.write")
  async update(
    @Req() req: ContextAwareRequest,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: unknown
  ) {
    const actor = await this.authorize(req);
    const input = SavePurchaseOrderScheduleSchema.safeParse(body);
    if (!input.success || input.data.expectedVersion === undefined) {
      throw new BadRequestException("Check the schedule settings and version.");
    }
    return this.recurring.save(actor, id, input.data);
  }

  @Post(":id/actions")
  @RequirePermission("purchasing.write")
  async change(
    @Req() req: ContextAwareRequest,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: unknown
  ) {
    const actor = await this.authorize(req);
    const input = ChangePurchaseOrderScheduleSchema.safeParse(body);
    if (!input.success) {
      throw new BadRequestException("Check the schedule action.");
    }
    return this.recurring.change(actor, id, input.data);
  }

  private async authorize(req: ContextAwareRequest) {
    const { tenantId, workspaceId, userId, tenantAdminRoleId } =
      toAuthenticatedWorkspaceContext(req);
    if (!tenantId || !workspaceId || !userId) {
      throw new ForbiddenException("Workspace access denied.");
    }
    await this.authorizeWorkspace.execute({ tenantId, workspaceId, userId, tenantAdminRoleId });
    return { tenantId, workspaceId, userId };
  }
}
