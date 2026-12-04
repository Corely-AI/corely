import { Inject, Injectable } from "@nestjs/common";
import { z } from "zod";
import { CrmImportJobSchema, CrmImportRowSchema } from "@corely/contracts";
import { EXT_KV_PORT, PrismaService, getPrismaClient, type ExtKvPort } from "@corely/data";
import type { TransactionContext } from "@corely/kernel";
import type {
  CrmImportRecord,
  CrmImportRepository,
  CrmImportRowRecord,
} from "../../application/ports/crm-import-repository.port";
const recordSchema = z.object({
  job: CrmImportJobSchema,
  userId: z.string(),
  workspaceId: z.string(),
  sourceDocumentId: z.string().nullable(),
  errorDocumentId: z.string().nullable(),
  sourceHash: z.string(),
  cursor: z.number().int(),
  resumePhase: z.enum(["PREVIEW", "APPLY"]).nullable(),
});
const rowSchema = z.object({
  row: CrmImportRowSchema,
  expectedUpdatedAt: z.string().nullable(),
  planHash: z.string(),
  customBeforeHash: z.string().optional(),
  customMetadataHash: z.string().optional(),
});
const scope = (workspaceId: string, id: string) => JSON.stringify(["imports", workspaceId, id]);
@Injectable()
export class ExtKvCrmImportRepository implements CrmImportRepository {
  constructor(
    @Inject(EXT_KV_PORT) private readonly kv: ExtKvPort,
    private readonly prisma: PrismaService
  ) {}
  async lock(tenantId: string, workspaceId: string, key: string, tx: TransactionContext) {
    await getPrismaClient(this.prisma, tx)
      .$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${JSON.stringify(["crm.import", tenantId, workspaceId, key])},0))::text`;
  }
  async get(tenantId: string, workspaceId: string, id: string, tx?: TransactionContext) {
    const value = await this.kv.get(
      { tenantId, moduleId: "crm", scope: scope(workspaceId, id), key: "job" },
      tx
    );
    return value ? (recordSchema.parse(value.value) as CrmImportRecord) : null;
  }
  async save(tenantId: string, record: CrmImportRecord, tx: TransactionContext) {
    await this.kv.set(
      {
        tenantId,
        moduleId: "crm",
        scope: scope(record.workspaceId, record.job.id),
        key: "job",
        value: record,
      },
      tx
    );
  }
  async recentIds(tenantId: string, workspaceId: string, userId: string, tx?: TransactionContext) {
    const value = await this.kv.get(
      { tenantId, moduleId: "crm", scope: scope(workspaceId, "user:" + userId), key: "recent" },
      tx
    );
    return value ? z.array(z.string()).max(20).parse(value.value) : [];
  }
  async saveRecentIds(
    tenantId: string,
    workspaceId: string,
    userId: string,
    ids: string[],
    tx: TransactionContext
  ) {
    await this.kv.set(
      {
        tenantId,
        moduleId: "crm",
        scope: scope(workspaceId, "user:" + userId),
        key: "recent",
        value: ids.slice(0, 20),
      },
      tx
    );
  }
  async rows(
    tenantId: string,
    workspaceId: string,
    id: string,
    version: number,
    offset: number,
    limit: number,
    tx?: TransactionContext
  ) {
    // Every point lookup is bounded; no unbounded extension-store list is needed to page a job.
    const keys = Array.from(
      { length: Math.min(50, limit) },
      (_, index) => "row:" + version + ":" + String(offset + index).padStart(4, "0")
    );
    const entries = await Promise.all(
      keys.map((key) =>
        this.kv.get({ tenantId, moduleId: "crm", scope: scope(workspaceId, id), key }, tx)
      )
    );
    return entries.flatMap((entry) =>
      entry ? [rowSchema.parse(entry.value) as CrmImportRowRecord] : []
    );
  }
  async saveRow(
    tenantId: string,
    workspaceId: string,
    id: string,
    version: number,
    record: CrmImportRowRecord,
    tx: TransactionContext
  ) {
    await this.kv.set(
      {
        tenantId,
        moduleId: "crm",
        scope: scope(workspaceId, id),
        key: "row:" + version + ":" + String(record.row.index).padStart(4, "0"),
        value: record,
      },
      tx
    );
  }
  async purgeRows(tenantId: string, workspaceId: string, id: string) {
    // Completed plans have at most 1,000 bounded rows per version. Expiration drops their PII.
    const entries = await this.kv.list({
      tenantId,
      moduleId: "crm",
      scope: scope(workspaceId, id),
    });
    for (const entry of entries) {
      if (entry.key.startsWith("row:")) {
        await this.kv.delete({
          tenantId,
          moduleId: "crm",
          scope: scope(workspaceId, id),
          key: entry.key,
        });
      }
    }
  }
}
