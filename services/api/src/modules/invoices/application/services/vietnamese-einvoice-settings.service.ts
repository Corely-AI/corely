import { timingSafeEqual } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import { EnvService } from "@corely/config";
import {
  VIETNAMESE_VAT_PILOT_START,
  type VietnameseEInvoiceSettingsInput,
} from "@corely/contracts";
import { ForbiddenError, NotFoundError } from "@corely/kernel";
import {
  VIETNAMESE_VAT_PROFILE_READ_PORT,
  type VietnameseVatProfileReadPort,
} from "../../../tax/public";
import {
  WORKSPACE_REPOSITORY_PORT,
  type WorkspaceRepositoryPort,
} from "../../../workspaces/public";
import { VietnameseEInvoiceProviderPort } from "../ports/vietnamese-einvoice-provider.port";
import type { VietnameseEInvoiceScope } from "../ports/vietnamese-einvoice-records.port";

const vietnameseTaxCode = /^[0-9]{10}(?:-[0-9]{3})?$/;

@Injectable()
export class VietnameseEInvoiceSettingsService {
  constructor(
    @Inject(WORKSPACE_REPOSITORY_PORT) private readonly workspaces: WorkspaceRepositoryPort,
    @Inject(VIETNAMESE_VAT_PROFILE_READ_PORT) private readonly vat: VietnameseVatProfileReadPort,
    private readonly provider: VietnameseEInvoiceProviderPort,
    @Inject(EnvService) private readonly env: Pick<EnvService, "getValue">
  ) {}

  async requireEligibleEntity(scope: VietnameseEInvoiceScope) {
    const workspace = await this.workspaces.getWorkspaceByIdWithLegalEntity(
      scope.tenantId,
      scope.workspaceId
    );
    const entity = workspace?.legalEntity;
    const taxCode = entity?.taxId;
    if (
      !workspace ||
      workspace.tenantId !== scope.tenantId ||
      !entity ||
      entity.tenantId !== scope.tenantId ||
      workspace.legalEntityId !== entity.id ||
      entity.countryCode !== "VN" ||
      entity.currency !== "VND" ||
      entity.kind !== "COMPANY" ||
      !taxCode ||
      !vietnameseTaxCode.test(taxCode)
    ) {
      throw new NotFoundError("The Vietnamese e-invoice pilot is unavailable for this workspace.");
    }
    const vatConfig = await this.vat
      .getProfile(
        scope.tenantId,
        scope.workspaceId,
        new Date(`${VIETNAMESE_VAT_PILOT_START}T00:00:00+07:00`)
      )
      .catch((error: unknown) => {
        if (error instanceof ForbiddenError) {
          return null;
        }
        throw error;
      });
    if (vatConfig?.profile.legalEntityId !== entity.id) {
      throw new NotFoundError("Approve the Vietnamese VAT profile before using e-invoices.");
    }
    return { legalEntityId: entity.id, taxCode };
  }

  available(scope: VietnameseEInvoiceScope, taxCode: string) {
    const sandbox = this.sandboxScope();
    return (
      this.provider.available &&
      scope.tenantId === sandbox.tenantId &&
      scope.workspaceId === sandbox.workspaceId &&
      taxCode === sandbox.taxCode
    );
  }

  view(
    scope: VietnameseEInvoiceScope,
    legalEntityId: string,
    taxCode: string,
    settings: VietnameseEInvoiceSettingsInput | null
  ) {
    const current = settings?.legalEntityId === legalEntityId ? settings : null;
    return {
      legalEntityId,
      enabled: current?.enabled ?? false,
      series: current?.series ?? null,
      providerAvailable: this.available(scope, taxCode),
      environment: "SANDBOX" as const,
    };
  }

  callbackScope(authorization: string | undefined) {
    const { tenantId, workspaceId, taxCode } = this.sandboxScope();
    const callbackSecret = this.env.getValue("MISA_EINVOICE_SANDBOX_CALLBACK_SECRET");
    if (
      !callbackSecret ||
      !tenantId ||
      !workspaceId ||
      !taxCode ||
      !authorization?.startsWith("Bearer ")
    ) {
      throw new ForbiddenError("Invalid sandbox callback authorization.");
    }
    const actual = Buffer.from(authorization.slice(7));
    const expected = Buffer.from(callbackSecret);
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
      throw new ForbiddenError("Invalid sandbox callback authorization.");
    }
    return { tenantId, workspaceId, taxCode };
  }

  private sandboxScope() {
    return {
      tenantId: this.env.getValue("MISA_EINVOICE_SANDBOX_TENANT_ID"),
      workspaceId: this.env.getValue("MISA_EINVOICE_SANDBOX_WORKSPACE_ID"),
      taxCode: this.env.getValue("MISA_EINVOICE_SANDBOX_TAX_CODE"),
    };
  }
}
