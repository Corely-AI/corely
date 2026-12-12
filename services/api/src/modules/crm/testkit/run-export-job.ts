/** Exact-job driver for disposable browser tests; never a deployed entry point. */
import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { PrismaService } from "@corely/data";
import { CrmExportDeliverySchema } from "@corely/contracts";
import { CrmModule } from "../crm.module";
import { CrmExportRunnerService } from "../application/services/crm-export-runner.service";
import {
  CRM_EXPORT_REPOSITORY,
  type CrmExportRepository,
} from "../application/ports/crm-export-repository.port";
async function main() {
  const database = new URL(process.env.DATABASE_URL ?? "");
  if (
    process.env.NODE_ENV !== "test" ||
    process.env.CRM_EXPORT_TEST_DRIVER_ENABLED !== "1" ||
    database.pathname !== "/corely_crm_617" ||
    !["corely-crm-617-pg", "127.0.0.1", "localhost"].includes(database.hostname)
  ) {
    throw new Error(
      "Export driver requires the explicitly enabled disposable CRM validation database"
    );
  }
  const [tenantId, workspaceId, jobId] = process.argv.slice(2);
  if (!tenantId || !workspaceId || !jobId) {
    throw new Error("Provide exact fixture tenant, workspace and export job");
  }
  const app = await NestFactory.createApplicationContext(CrmModule, { logger: ["error"] });
  try {
    const repo = app.get<CrmExportRepository>(CRM_EXPORT_REPOSITORY);
    const record = await repo.get(tenantId, workspaceId, jobId);
    if (!record) {
      throw new Error("No export job belongs to the supplied fixture scope");
    }
    const events = await app.get(PrismaService).outboxEvent.findMany({
      where: { tenantId, eventType: "crm.export.requested" },
      orderBy: { createdAt: "desc" },
      take: 1000,
    });
    const parsed = events
      .map((e) => CrmExportDeliverySchema.parse(JSON.parse(e.payloadJson)))
      .find(
        (e) =>
          e.jobId === jobId && e.workspaceId === workspaceId && e.version === record.job.version
      );
    if (!parsed) {
      throw new Error("No matching export delivery");
    }
    const { version } = parsed;
    await app.get(CrmExportRunnerService).run(tenantId, { workspaceId, jobId, version });
    console.log("Selected export job processed");
  } finally {
    await app.close();
  }
}
main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Export driver failed");
  process.exitCode = 1;
});
