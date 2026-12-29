import { BadRequestException, Inject, Injectable } from "@nestjs/common";
import { ExpenseMealCustomerUnavailableCode } from "@corely/contracts";
import type { TransactionContext, UseCaseContext } from "@corely/kernel";
import { GetWorkspacePermissionsUseCase } from "../../identity/public";
import { CUSTOMER_QUERY_PORT, type CustomerQueryPort } from "../../party/public";
import { TenantEntitlementService } from "../../platform/public";

@Injectable()
export class MealCustomerService {
  constructor(
    private readonly permissions: GetWorkspacePermissionsUseCase,
    private readonly entitlement: TenantEntitlementService,
    @Inject(CUSTOMER_QUERY_PORT)
    private readonly customers: Pick<CustomerQueryPort, "getCustomerBillingSnapshot">
  ) {}

  async assertReferenceAllowed(
    customerPartyId: string | undefined,
    ctx: UseCaseContext,
    tx?: TransactionContext
  ) {
    if (!customerPartyId) {
      return;
    }
    const { tenantId, workspaceId, userId } = ctx;
    if (tenantId && workspaceId && userId) {
      const { permissions } = await this.permissions.execute(ctx, tx);
      const key = "party.customers.read";
      const entitled = await this.entitlement.getTenantEntitlement(tenantId, tx);
      if (
        !permissions.denied?.includes(key) &&
        (permissions.allowAll || permissions.allowed?.includes(key)) &&
        entitled.isAppEnabled("parties") &&
        (await this.customers.getCustomerBillingSnapshot(tenantId, customerPartyId))
      ) {
        return;
      }
    }
    throw new BadRequestException({
      code: ExpenseMealCustomerUnavailableCode,
      message: "Remove the unavailable customer reference and enter participants manually",
    });
  }
}
