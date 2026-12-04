import type {
  CrmPersonExportFieldSchema,
  CrmCompanyExportFieldSchema,
  CrmLeadExportFieldSchema,
  CrmDealExportFieldSchema,
  PartyDto,
} from "@corely/contracts";
import type { z } from "zod";
import type { DealAggregate } from "./deal.aggregate";
import type { LeadAggregate } from "./lead.aggregate";

export type CrmExportRow = { recordId: string; version: string; cells: string[] };
type CellValue = string | number | null | undefined;
type Fields = {
  PEOPLE: z.infer<typeof CrmPersonExportFieldSchema>;
  COMPANIES: z.infer<typeof CrmCompanyExportFieldSchema>;
  LEADS: z.infer<typeof CrmLeadExportFieldSchema>;
  DEALS: z.infer<typeof CrmDealExportFieldSchema>;
};
function project<T extends string>(
  id: string,
  version: string,
  fields: readonly T[],
  values: Record<T, CellValue>
): CrmExportRow {
  return {
    recordId: id,
    version,
    cells: fields.map((field) =>
      values[field] === null || values[field] === undefined ? "" : String(values[field])
    ),
  };
}
export function personExportRow(row: PartyDto, fields: readonly Fields["PEOPLE"][]) {
  return project(row.id, row.updatedAt, fields, {
    recordId: row.id,
    displayName: row.displayName,
    firstName: row.firstName,
    lastName: row.lastName,
    email: row.email,
    phone: row.phone,
    jobTitle: row.jobTitle,
    website: row.website,
    lifecycleStatus: row.lifecycleStatus,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  });
}
export function companyExportRow(row: PartyDto, fields: readonly Fields["COMPANIES"][]) {
  return project(row.id, row.updatedAt, fields, {
    recordId: row.id,
    displayName: row.displayName,
    organizationName: row.organizationName,
    email: row.email,
    phone: row.phone,
    website: row.website,
    industry: row.industry,
    lifecycleStatus: row.lifecycleStatus,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  });
}
export function leadExportRow(row: LeadAggregate, fields: readonly Fields["LEADS"][]) {
  return project(row.id, row.updatedAt.toISOString(), fields, {
    recordId: row.id,
    firstName: row.firstName,
    lastName: row.lastName,
    companyName: row.companyName,
    email: row.email,
    phone: row.phone,
    source: row.source,
    status: row.status,
    ownerUserId: row.ownerUserId,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  });
}
export function dealExportRow(row: DealAggregate, fields: readonly Fields["DEALS"][]) {
  return project(row.id, String(row.version ?? 0) + ":" + row.updatedAt.toISOString(), fields, {
    recordId: row.id,
    title: row.title,
    partyId: row.partyId,
    companyId: row.companyId,
    pipelineId: row.pipelineId,
    stageId: row.stageId,
    status: row.status,
    amount: row.amountCents === null ? null : (row.amountCents / 100).toFixed(2),
    currency: row.currency,
    probability: row.probability,
    expectedCloseDate: row.expectedCloseDate,
    ownerUserId: row.ownerUserId,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  });
}
