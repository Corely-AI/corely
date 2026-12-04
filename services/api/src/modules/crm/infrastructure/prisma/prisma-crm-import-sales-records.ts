import { Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PrismaService, getPrismaClient } from "@corely/data";
import { ConflictError, ValidationError, type TransactionContext } from "@corely/kernel";
import type {
  CrmImportSalesRecords,
  ImportSalesType,
  ImportLeadPatch,
  ImportSalesMatch,
} from "../../application/ports/crm-import-sales-records.port";
@Injectable()
export class PrismaCrmImportSalesRecords implements CrmImportSalesRecords {
  constructor(private readonly prisma: PrismaService) {}
  async lock(tenantId: string, type: ImportSalesType, id: string, tx: TransactionContext) {
    const table = type === "LEADS" ? Prisma.sql`crm."Lead"` : Prisma.sql`crm."Deal"`;
    await getPrismaClient(this.prisma, tx)
      .$queryRaw`SELECT id FROM ${table} WHERE "tenantId"=${tenantId} AND id=${id} FOR UPDATE`;
  }
  async match(
    tenantId: string,
    type: ImportSalesType,
    strategy: "ID" | "EMAIL" | "PHONE",
    value: string,
    tx?: TransactionContext
  ): Promise<ImportSalesMatch[]> {
    const client = getPrismaClient(this.prisma, tx);
    if (type === "DEALS") {
      if (strategy !== "ID") {
        throw new ValidationError("Match Deals by record ID");
      }
      const record = await client.deal.findFirst({
        where: { tenantId, id: value },
        select: {
          id: true,
          title: true,
          status: true,
          updatedAt: true,
          stageId: true,
          pipelineId: true,
          partyId: true,
        },
      });
      return record
        ? [
            {
              id: record.id,
              displayName: record.title,
              status: record.status,
              updatedAt: record.updatedAt.toISOString(),
              stageId: record.stageId,
              pipelineId: record.pipelineId,
              partyId: record.partyId,
            },
          ]
        : [];
    }
    const normalized =
      strategy === "PHONE"
        ? value.replace(/[^0-9]/g, "").replace(value.trim().startsWith("00") ? /^00/ : /^$/, "")
        : value.trim().toLowerCase();
    if (strategy === "PHONE" && normalized.length < 7) {
      throw new ValidationError("Use a complete phone number for matching");
    }
    if (tx && strategy !== "ID") {
      await client.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${JSON.stringify(["crm.import.lead-match", tenantId, strategy, normalized])},0))::text`;
    }
    const where =
      strategy === "ID"
        ? Prisma.sql`id=${value}`
        : strategy === "EMAIL"
          ? Prisma.sql`lower(trim(email))=${normalized} AND status::text <> 'CONVERTED'`
          : Prisma.sql`regexp_replace(regexp_replace(trim(phone),'^00',''),'[^0-9]','','g')=${normalized} AND status::text <> 'CONVERTED'`;
    const records = await client.$queryRaw<
      {
        id: string;
        firstName: string | null;
        lastName: string | null;
        email: string | null;
        companyName: string | null;
        status: string;
        updatedAt: Date;
      }[]
    >`
      SELECT id,"firstName","lastName",email,"companyName",status,"updatedAt" FROM crm."Lead"
      WHERE "tenantId"=${tenantId} AND (${where}) ORDER BY id LIMIT 51`;
    return records.map((record) => ({
      id: record.id,
      displayName:
        [record.firstName, record.lastName].filter(Boolean).join(" ") ||
        record.companyName ||
        record.email ||
        record.id,
      status: record.status,
      updatedAt: record.updatedAt.toISOString(),
    }));
  }
  async patchLead(
    tenantId: string,
    id: string,
    patch: ImportLeadPatch,
    now: Date,
    tx: TransactionContext
  ) {
    const updated = await getPrismaClient(this.prisma, tx).lead.updateMany({
      where: { tenantId, id, status: { not: "CONVERTED" } },
      data: { ...patch, updatedAt: now },
    });
    if (updated.count !== 1) {
      throw new ConflictError("Lead changed after preview");
    }
  }
}
