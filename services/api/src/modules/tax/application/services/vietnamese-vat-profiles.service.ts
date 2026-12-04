import { Inject, Injectable } from "@nestjs/common";
import {
  VIETNAMESE_VAT_RULE_VERSION,
  VietnameseVatProfileSetupInputSchema,
  type VietnameseVatProfileSetupInput,
} from "@corely/contracts";
import {
  AUDIT_PORT,
  UNIT_OF_WORK,
  ForbiddenError,
  type AuditPort,
  type UnitOfWorkPort,
} from "@corely/kernel";
import {
  WORKSPACE_REPOSITORY_PORT,
  type WorkspaceRepositoryPort,
} from "../../../workspaces/public";
import { CLOCK_PORT_TOKEN } from "../../../../shared/ports/clock.port";
import type { ClockPort } from "@corely/kernel";
import {
  VietnameseVatProfilePort,
  type VietnameseVatProfileReadPort,
} from "../ports/vietnamese-vat-profile.port";
import { AccountingApplication } from "../../../accounting";

@Injectable()
export class VietnameseVatProfilesService implements VietnameseVatProfileReadPort {
  constructor(
    @Inject(WORKSPACE_REPOSITORY_PORT) private readonly workspaces: WorkspaceRepositoryPort,
    private readonly profiles: VietnameseVatProfilePort,
    private readonly accounting: AccountingApplication,
    @Inject(UNIT_OF_WORK) private readonly uow: UnitOfWorkPort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort
  ) {}

  async resolveLegalEntity(tenantId: string, workspaceId: string) {
    const workspace = await this.workspaces.getWorkspaceByIdWithLegalEntity(tenantId, workspaceId);
    const entity = workspace?.legalEntity;
    if (
      !workspace ||
      workspace.tenantId !== tenantId ||
      !entity ||
      workspace.legalEntityId !== entity.id ||
      entity.tenantId !== tenantId ||
      entity.kind !== "COMPANY" ||
      entity.countryCode !== "VN" ||
      entity.currency !== "VND"
    ) {
      throw new ForbiddenError("Select the authorized Vietnamese company for VAT review.");
    }
    const ledger = await this.accounting.getSetupStatus.getStatus(tenantId);
    if (ledger.settings?.reportingProfile?.legalEntityId !== entity.id) {
      throw new ForbiddenError(
        "Activate the Vietnamese accounting pilot for this legal entity first."
      );
    }
    return entity.id;
  }

  async getProfile(tenantId: string, workspaceId: string, at: Date) {
    const legalEntityId = await this.resolveLegalEntity(tenantId, workspaceId);
    const existing = await this.profiles.getActive(workspaceId, at);
    return existing?.profile.legalEntityId === legalEntityId ? existing : null;
  }

  async configure(
    tenantId: string,
    workspaceId: string,
    userId: string,
    input: VietnameseVatProfileSetupInput
  ) {
    const approved = VietnameseVatProfileSetupInputSchema.parse(input);
    const legalEntityId = await this.resolveLegalEntity(tenantId, workspaceId);
    if (approved.legalEntityId !== legalEntityId) {
      throw new ForbiddenError("Approve VAT classifications for the active legal entity.");
    }
    return this.uow.withinTransaction(async (tx) => {
      const current = await this.profiles.create(
        workspaceId,
        {
          legalEntityId,
          method: "DEDUCTION",
          ruleVersion: VIETNAMESE_VAT_RULE_VERSION,
          classifications: approved.classifications,
          reviewedBy: userId,
          reviewedAt: this.clock.now().toISOString(),
        },
        tx
      );
      await this.audit.log(
        {
          tenantId,
          userId,
          entityId: current.id,
          entityType: "TaxProfile",
          action: "tax.vietnamese-vat.profile-approved",
          metadata: { workspaceId, legalEntityId, ruleVersion: current.profile.ruleVersion },
        },
        tx
      );
      return current;
    });
  }
}
