import { Injectable } from "@nestjs/common";
import {
  CrmPersonExportFieldSchema,
  CrmCompanyExportFieldSchema,
  CrmLeadExportFieldSchema,
  CrmDealExportFieldSchema,
  CRM_EXPORT_MAX_ROWS,
  CRM_EXPORT_MAX_BYTES,
  CRM_EXPORT_RETENTION_HOURS,
  type CrmExportQuery,
  type CrmExportField,
  type CrmExportMetadata,
  type CrmRecordKind,
} from "@corely/contracts";
import { ForbiddenError, type UseCaseContext, type TransactionContext } from "@corely/kernel";
import { hasPermission } from "../../../../shared/permissions/effective-permissions";
import { CrmJobAccessService } from "./crm-job-access.service";

const fields: Record<CrmRecordKind, readonly CrmExportField[]> = {
  PEOPLE: CrmPersonExportFieldSchema.options,
  COMPANIES: CrmCompanyExportFieldSchema.options,
  LEADS: CrmLeadExportFieldSchema.options,
  DEALS: CrmDealExportFieldSchema.options,
};
const requiresPartyRead = (object: CrmRecordKind, selected: readonly string[]) =>
  object === "PEOPLE" ||
  object === "COMPANIES" ||
  (object === "DEALS" && selected.some((field) => field === "partyId" || field === "companyId"));

@Injectable()
export class CrmExportAccessService {
  constructor(private readonly jobs: CrmJobAccessService) {}
  async assert(
    ctx: UseCaseContext,
    query: CrmExportQuery | CrmRecordKind,
    tx?: TransactionContext
  ) {
    const object = typeof query === "string" ? query : query.object;
    const selected = typeof query === "string" ? [] : query.fields;
    const required = ["crm.exports.manage", "crm.deals.read"];
    if (requiresPartyRead(object, selected)) {
      required.push("party.customers.read");
    }
    return this.jobs.assert(ctx, required, tx);
  }
  async metadata(ctx: UseCaseContext, object: CrmRecordKind): Promise<CrmExportMetadata> {
    const { permissions } = await this.jobs.current(ctx);
    const required = [
      "crm.exports.manage",
      "crm.deals.read",
      ...(requiresPartyRead(object, []) ? ["party.customers.read"] : []),
    ];
    if (required.some((key) => !hasPermission(permissions, key))) {
      throw new ForbiddenError("Current CRM export access is required");
    }
    const canReadParties = hasPermission(permissions, "party.customers.read");
    return {
      object,
      fields: fields[object].filter(
        (field) => canReadParties || !requiresPartyRead(object, [field])
      ),
      maxRows: CRM_EXPORT_MAX_ROWS,
      maxBytes: CRM_EXPORT_MAX_BYTES,
      retentionHours: CRM_EXPORT_RETENTION_HOURS,
    };
  }
}
