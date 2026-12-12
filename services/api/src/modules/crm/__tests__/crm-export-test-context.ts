import {
  CrmExportJobSchema,
  type CrmExportQuery,
  CrmExportDeliverySchema,
} from "@corely/contracts";
import { UNIT_OF_WORK, type UnitOfWorkPort } from "@corely/kernel";
import { CrmExportRunnerService } from "../application/services/crm-export-runner.service";
import {
  CRM_EXPORT_REPOSITORY,
  type CrmExportRepository,
} from "../application/ports/crm-export-repository.port";
import { createImportTestContext } from "./crm-import-test-context";
export async function createExportTestContext() {
  const t = await createImportTestContext();
  const runner = t.module.get(CrmExportRunnerService);
  const repo = t.module.get<CrmExportRepository>(CRM_EXPORT_REPOSITORY);
  async function create(auth: Record<string, string>, query: CrmExportQuery, key = "export") {
    return CrmExportJobSchema.parse(
      (await t.api.post("/crm/exports").set(auth).send({ query, idempotencyKey: key }).expect(201))
        .body
    );
  }
  async function get(auth: Record<string, string>, id: string) {
    return CrmExportJobSchema.parse(
      (
        await t.api
          .get("/crm/exports/" + id)
          .set(auth)
          .expect(200)
      ).body
    );
  }
  async function run(tenantId: string, id: string) {
    const events = await t.db.client.outboxEvent.findMany({
      where: { tenantId, eventType: "crm.export.requested" },
      orderBy: { createdAt: "desc" },
    });
    const delivery = events
      .map((e) => CrmExportDeliverySchema.parse(JSON.parse(e.payloadJson)))
      .find((e) => e.jobId === id);
    if (!delivery) {
      throw new Error("Missing export delivery");
    }
    const { workspaceId, jobId, version } = delivery;
    await runner.run(tenantId, { workspaceId, jobId, version });
  }
  async function expire(tenantId: string, workspaceId: string, id: string) {
    const record = await repo.get(tenantId, workspaceId, id);
    if (!record) {
      throw new Error("Missing export");
    }
    await t.module.get<UnitOfWorkPort>(UNIT_OF_WORK).withinTransaction(async (tx) => {
      record.job.expiresAt = new Date(Date.now() - 1000).toISOString();
      await repo.save(tenantId, record, tx);
    });
  }
  return {
    ...t,
    exportRunner: runner,
    exportsRepo: repo,
    createExport: create,
    getExport: get,
    runExport: run,
    expireExport: expire,
  };
}
export type ExportTestContext = Awaited<ReturnType<typeof createExportTestContext>>;
