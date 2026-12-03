import { Inject, Injectable } from "@nestjs/common";
import { z, ZodError } from "zod";
import {
  DEFAULT_DEAL_PIPELINE_ID,
  CreateCustomerInputSchema,
  UpdateCustomerInputSchema,
  CreateLeadInputSchema,
  CreateDealInputSchema,
  UpdateDealInputSchema,
  type CrmImportRow,
  type CrmImportMapping,
} from "@corely/contracts";
import {
  ConflictError,
  NotFoundError,
  ValidationError,
  isErr,
  type UseCaseContext,
} from "@corely/kernel";
import { PARTY_QUERY_PORT, type PartyQueryPort, PartyImportService } from "../../../party/public";
import {
  CRM_IMPORT_SALES_RECORDS,
  type CrmImportSalesRecords,
  type ImportSalesMatch,
} from "../ports/crm-import-sales-records.port";
import type { CrmImportRecord, CrmImportRowRecord } from "../ports/crm-import-repository.port";
import { CrmImportValuesService } from "./crm-import-values.service";
import { CreateLeadUseCase } from "../use-cases/create-lead/create-lead.usecase";
import { CreateDealUseCase } from "../use-cases/create-deal/create-deal.usecase";
import { UpdateDealUseCase } from "../use-cases/update-deal/update-deal.usecase";
import { MoveDealStageUseCase } from "../use-cases/move-deal-stage/move-deal-stage.usecase";
import { DealPipelineService, isOpenPipelineStage } from "../deal-pipeline.service";
import { stableDigest } from "../../../../shared/utils/stable-digest";

const partyFields = [
  "displayName",
  "firstName",
  "lastName",
  "organizationName",
  "email",
  "phone",
  "jobTitle",
  "department",
  "website",
  "industry",
  "vatId",
  "notes",
  "tags",
  "lifecycleStatus",
  "birthday",
];
const leadFields = ["firstName", "lastName", "companyName", "email", "phone", "notes"];
const dealFields = [
  "title",
  "partyId",
  "currency",
  "amountCents",
  "probability",
  "expectedCloseDate",
  "notes",
  "tags",
];
const pick = (values: CrmImportRow["values"], fields: string[], keepNull = false) =>
  Object.fromEntries(
    fields
      .filter((field) => values[field] !== undefined && (keepNull || values[field] !== null))
      .map((field) => [field, values[field]])
  );
const string = (values: CrmImportRow["values"], field: string) =>
  typeof values[field] === "string" ? (values[field] as string) : "";
type Match = Omit<ImportSalesMatch, "status"> & { status?: string };
@Injectable()
export class CrmImportRowsService {
  constructor(
    private readonly identities: PartyImportService,
    @Inject(PARTY_QUERY_PORT) private readonly parties: PartyQueryPort,
    @Inject(CRM_IMPORT_SALES_RECORDS) private readonly sales: CrmImportSalesRecords,
    private readonly values: CrmImportValuesService,
    private readonly createLead: CreateLeadUseCase,
    private readonly createDeal: CreateDealUseCase,
    private readonly updateDeal: UpdateDealUseCase,
    private readonly moveDeal: MoveDealStageUseCase,
    private readonly pipeline: DealPipelineService
  ) {}
  private finish(
    row: CrmImportRow,
    expectedUpdatedAt: string | null,
    extra: { customBeforeHash?: string; customMetadataHash?: string } = {}
  ): CrmImportRowRecord {
    return {
      row,
      expectedUpdatedAt,
      ...extra,
      planHash: stableDigest([
        row.action,
        row.matchedId,
        expectedUpdatedAt,
        row.values,
        row.customValues,
        row.errors,
        extra,
      ]),
    };
  }
  private async matches(
    record: CrmImportRecord,
    values: CrmImportRow["values"],
    ctx: UseCaseContext
  ): Promise<Match[]> {
    const mapping = record.job.mapping!;
    if (mapping.match === "NONE") {
      return [];
    }
    const field = { ID: "recordId", EMAIL: "email", PHONE: "phone", DOMAIN: "website" }[
      mapping.match
    ];
    const value = string(values, field);
    if (!value) {
      throw new ValidationError("A matching value is required");
    }
    if (mapping.match === "EMAIL") {
      z.string().email().parse(value);
    }
    if (record.job.destination === "PEOPLE" || record.job.destination === "COMPANIES") {
      return this.identities.matches(
        ctx.tenantId,
        record.job.destination === "PEOPLE" ? "INDIVIDUAL" : "ORGANIZATION",
        mapping.match,
        value,
        ctx.transaction
      );
    }
    if (mapping.match === "DOMAIN") {
      throw new ValidationError("Domain matching is available for Companies");
    }
    return this.sales.match(
      ctx.tenantId,
      record.job.destination,
      mapping.match,
      value,
      ctx.transaction
    );
  }
  private async relationship(id: string, kind: "ORGANIZATION" | undefined, ctx: UseCaseContext) {
    const group = await this.parties.identityGroupIds(ctx.tenantId, id, ctx.transaction);
    const identity = group[0]
      ? await this.parties.getSalesIdentity(ctx.tenantId, group[0], ctx.transaction)
      : null;
    if (
      !identity ||
      identity.archivedAt ||
      (kind && identity.kind !== kind) ||
      identity.roles.some((role) => !["CUSTOMER", "CONTACT", "SUPPLIER"].includes(role))
    ) {
      throw new ValidationError("Use an active sales identity ID for this relationship");
    }
    return identity.id;
  }
  async prepare(
    record: CrmImportRecord,
    index: number,
    raw: string[],
    duplicate: boolean,
    ctx: UseCaseContext
  ): Promise<CrmImportRowRecord> {
    const mapping = record.job.mapping!;
    const parsed = this.values.parse(
      record.job.destination,
      mapping,
      raw,
      record.job.headers.length
    );
    const row: CrmImportRow = {
      index,
      action: "ERROR",
      status: "PREVIEW",
      values: parsed.values,
      customValues: {},
      matchedId: null,
      recordId: null,
      errors: parsed.errors,
      warnings: [],
    };
    if (row.errors.length) {
      return this.finish(row, null);
    }
    try {
      if (duplicate && mapping.duplicates !== "CREATE") {
        row.action = "SKIP";
        row.warnings.push("An earlier record in this file has the same matching key");
        return this.finish(row, null);
      }
      const matches = await this.matches(record, row.values, ctx);
      if (mapping.match === "ID" && !matches.length) {
        throw new ValidationError("Matching record ID not found");
      }
      if (matches.length > 1 && mapping.duplicates !== "CREATE") {
        throw new ValidationError("Multiple records match; merge duplicates or match a record ID");
      }
      const match = matches[0];
      row.action =
        mapping.duplicates === "CREATE" || !match
          ? "CREATE"
          : mapping.duplicates === "SKIP"
            ? "SKIP"
            : "UPDATE";
      row.matchedId = row.action === "CREATE" ? null : (match?.id ?? null);
      if (row.action === "SKIP") {
        return this.finish(row, null);
      }
      if (row.action === "CREATE" && matches.length) {
        row.warnings.push("A new record will be created despite existing matches");
      }
      if (record.job.destination === "PEOPLE" || record.job.destination === "COMPANIES") {
        if (row.values.companyId) {
          row.values.companyId = await this.relationship(
            string(row.values, "companyId"),
            "ORGANIZATION",
            ctx
          );
        }
        const custom = await this.values.customValues(
          ctx.tenantId,
          record.job.destination,
          mapping,
          raw,
          row.action === "UPDATE" ? match.id : undefined
        );
        row.customValues = custom.values;
        if (row.action === "CREATE") {
          row.values.lifecycleStatus = row.values.lifecycleStatus ?? "LEAD";
          if (record.job.destination === "COMPANIES") {
            row.values.organizationName = row.values.organizationName ?? row.values.displayName;
          }
          CreateCustomerInputSchema.parse({
            ...pick(row.values, partyFields),
            kind: record.job.destination === "PEOPLE" ? "INDIVIDUAL" : "ORGANIZATION",
            role: "CONTACT",
            customFieldValues: custom.values,
          });
        } else {
          UpdateCustomerInputSchema.parse({
            id: match.id,
            patch: {
              ...pick(row.values, partyFields, true),
              ...(Object.keys(mapping.customFields).length
                ? { customFieldValues: custom.values }
                : {}),
            },
          });
        }
        return this.finish(row, row.action === "UPDATE" ? match.updatedAt : null, {
          customBeforeHash: custom.beforeHash,
          customMetadataHash: custom.metadataHash,
        });
      }
      if (record.job.destination === "LEADS") {
        if (row.action === "UPDATE" && match.status === "CONVERTED") {
          throw new ValidationError("Converted leads cannot be updated by import");
        }
        if (row.values.email) {
          z.string().email().parse(row.values.email);
        }
        if (row.action === "CREATE") {
          if (!leadFields.slice(0, 4).some((field) => row.values[field])) {
            throw new ValidationError("Map at least a name, company or email for a new Lead");
          }
          CreateLeadInputSchema.parse({ ...pick(row.values, leadFields), source: "IMPORT" });
          row.values.source = "IMPORT";
          row.values.status = "NEW";
          row.values.ownerUserId = ctx.userId ?? null;
        }
      } else {
        if (row.action === "UPDATE" && match.status !== "OPEN") {
          throw new ValidationError("Only open Deals can be updated by import");
        }
        if (row.values.partyId) {
          row.values.partyId = await this.relationship(
            string(row.values, "partyId"),
            undefined,
            ctx
          );
        }
        const pipelineId =
          string(row.values, "pipelineId") || match?.pipelineId || DEFAULT_DEAL_PIPELINE_ID;
        if (row.action === "UPDATE" && pipelineId !== match.pipelineId) {
          throw new ValidationError("A Deal cannot move to another pipeline");
        }
        const pipeline = await this.pipeline.getById(ctx.tenantId, pipelineId, ctx.transaction);
        if (pipeline.isArchived) {
          throw new ValidationError("Choose an active pipeline");
        }
        row.values.pipelineId = pipeline.id;
        const stages = pipeline.stages;
        if (row.action === "CREATE" || row.values.stageId) {
          const stage = stages.find(
            (item) =>
              isOpenPipelineStage(item) && (!row.values.stageId || item.id === row.values.stageId)
          );
          if (!stage) {
            throw new ValidationError("Choose an open pipeline stage");
          }
          row.values.stageId = stage.id;
        }
        if (row.action === "CREATE") {
          const input = CreateDealInputSchema.parse({
            ...pick(row.values, dealFields),
            stageId: row.values.stageId,
            pipelineId: row.values.pipelineId,
          });
          row.values.currency = input.currency;
        } else if (Object.keys(pick(row.values, dealFields)).length) {
          UpdateDealInputSchema.parse({ dealId: match.id, ...pick(row.values, dealFields) });
        } else if (!row.values.stageId) {
          throw new ValidationError("Map a Deal field to update");
        }
      }
      return this.finish(row, row.action === "UPDATE" ? match.updatedAt : null);
    } catch (error) {
      row.action = "ERROR";
      if (error instanceof ZodError) {
        row.errors.push(
          ...error.issues.slice(0, 5).map((issue) => ({
            field: issue.path.join(".") || "record",
            message: issue.message.slice(0, 300),
          }))
        );
      } else if (
        error instanceof ValidationError ||
        error instanceof ConflictError ||
        error instanceof NotFoundError
      ) {
        row.errors.push({ field: "record", message: error.message.slice(0, 300) });
      } else {
        throw error;
      }
      return this.finish(row, null);
    }
  }
  async apply(
    record: CrmImportRecord,
    plan: CrmImportRowRecord,
    rowKey: string,
    ctx: UseCaseContext
  ): Promise<string | null> {
    const row = plan.row,
      mapping = record.job.mapping!;
    if (row.action === "ERROR" || row.action === "SKIP") {
      return null;
    }
    if (!ctx.transaction) {
      throw new ValidationError("Import rows require a transaction");
    }
    if (record.job.destination === "DEALS") {
      await this.pipeline.lockForWrite(
        ctx.tenantId,
        string(row.values, "pipelineId") || DEFAULT_DEAL_PIPELINE_ID,
        ctx.transaction
      );
    }
    // Matching evidence is locked inside the row transaction. Fresh plans are compared before entering it.
    if (mapping.duplicates !== "CREATE") {
      const current = await this.matches(record, row.values, ctx);
      if (
        (row.action === "CREATE" && current.length) ||
        (row.action === "UPDATE" && (current.length !== 1 || current[0].id !== row.matchedId))
      ) {
        throw new ConflictError("Matching records changed after preview");
      }
    }
    if (row.values.partyId) {
      const current = await this.relationship(string(row.values, "partyId"), undefined, ctx);
      if (current !== row.values.partyId) {
        throw new ConflictError("Party relationship changed after preview");
      }
      if (record.job.destination === "DEALS") {
        await this.identities.lockSalesIdentity(current, ctx);
      }
    }
    if (row.values.companyId) {
      const current = await this.relationship(string(row.values, "companyId"), "ORGANIZATION", ctx);
      if (current !== row.values.companyId) {
        throw new ConflictError("Company relationship changed after preview");
      }
    }
    if (record.job.destination === "PEOPLE" || record.job.destination === "COMPANIES") {
      const kind = record.job.destination === "PEOPLE" ? "INDIVIDUAL" : "ORGANIZATION";
      const companyId =
        mapping.fields.companyId === undefined
          ? undefined
          : string(row.values, "companyId") || null;
      const change =
        row.action === "CREATE"
          ? {
              mode: "CREATE" as const,
              data: CreateCustomerInputSchema.parse({
                ...pick(row.values, partyFields),
                kind,
                role: "CONTACT",
                customFieldValues: row.customValues,
              }),
            }
          : {
              mode: "UPDATE" as const,
              id: row.matchedId!,
              expectedUpdatedAt: plan.expectedUpdatedAt!,
              customBeforeHash: plan.customBeforeHash,
              patch: UpdateCustomerInputSchema.parse({
                id: row.matchedId,
                patch: {
                  ...pick(row.values, partyFields, true),
                  ...(Object.keys(mapping.customFields).length
                    ? { customFieldValues: row.customValues }
                    : {}),
                },
              }).patch,
            };
      return this.identities.apply(kind, change, companyId, rowKey, ctx);
    }
    let current: ImportSalesMatch | undefined;
    if (row.action === "UPDATE") {
      await this.sales.lock(ctx.tenantId, record.job.destination, row.matchedId!, ctx.transaction);
      current = (
        await this.sales.match(
          ctx.tenantId,
          record.job.destination,
          "ID",
          row.matchedId!,
          ctx.transaction
        )
      )[0];
      if (!current || current.updatedAt !== plan.expectedUpdatedAt) {
        throw new ConflictError("Record changed after preview");
      }
    }
    if (record.job.destination === "LEADS") {
      if (row.action === "CREATE") {
        const result = await this.createLead.execute(
          CreateLeadInputSchema.parse({
            ...pick(row.values, leadFields),
            source: "IMPORT",
            ownerUserId: ctx.userId,
          }),
          ctx
        );
        if (isErr(result)) {
          throw result.error;
        }
        return result.value.lead.id;
      }
      if (current?.status === "CONVERTED") {
        throw new ConflictError("Lead was converted after preview");
      }
      const patch = pick(row.values, leadFields, true);
      await this.sales.patchLead(ctx.tenantId, row.matchedId!, patch, new Date(), ctx.transaction);
      return row.matchedId;
    }
    if (row.action === "CREATE") {
      const result = await this.createDeal.execute(
        CreateDealInputSchema.parse({
          ...pick(row.values, dealFields),
          stageId: row.values.stageId,
          pipelineId: row.values.pipelineId,
          idempotencyKey: rowKey,
        }),
        ctx
      );
      if (isErr(result)) {
        throw result.error;
      }
      return result.value.deal.id;
    }
    if (current?.status !== "OPEN") {
      throw new ConflictError("Deal was closed after preview");
    }
    const patch = pick(row.values, dealFields);
    if (Object.keys(patch).length) {
      const result = await this.updateDeal.execute(
        UpdateDealInputSchema.parse({ dealId: row.matchedId, ...patch }),
        ctx
      );
      if (isErr(result)) {
        throw result.error;
      }
    }
    if (row.values.stageId && row.values.stageId !== current.stageId) {
      const result = await this.moveDeal.execute(
        { dealId: row.matchedId!, newStageId: string(row.values, "stageId") },
        ctx
      );
      if (isErr(result)) {
        throw result.error;
      }
    }
    return row.matchedId;
  }
}
