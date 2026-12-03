/** Local browser-test driver for the API-hosted import use case; never a deployed entry point. */
import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { PrismaService } from "@corely/data";
import { CrmImportBatchSchema } from "@corely/contracts";
import { CrmModule } from "../crm.module";
import { CrmImportRunnerService } from "../application/services/crm-import-runner.service";
import {
  CRM_IMPORT_REPOSITORY,
  type CrmImportRepository,
} from "../application/ports/crm-import-repository.port";

async function main() {
  const database = new URL(process.env.DATABASE_URL ?? "");
  if (
    process.env.NODE_ENV !== "test" ||
    process.env.CRM_IMPORT_TEST_DRIVER_ENABLED !== "1" ||
    database.pathname !== "/corely_crm_617" ||
    !["corely-crm-617-pg", "127.0.0.1", "localhost"].includes(database.hostname)
  ) {
    throw new Error(
      "This driver requires the explicitly enabled disposable CRM validation database"
    );
  }
  const [tenantId, workspaceId, jobId] = process.argv.slice(2);
  if (!tenantId || !workspaceId || !jobId) {
    throw new Error("Provide an exact fixture tenant, workspace and import job");
  }
  const app = await NestFactory.createApplicationContext(CrmModule, { logger: ["error"] });
  try {
    const prisma = app.get(PrismaService),
      repo = app.get<CrmImportRepository>(CRM_IMPORT_REPOSITORY),
      runner = app.get(CrmImportRunnerService);
    const record = await repo.get(tenantId, workspaceId, jobId);
    if (!record) {
      throw new Error("No import job belongs to the supplied fixture scope");
    }
    const seen = new Set<string>();
    for (let iteration = 0; iteration < 250; iteration++) {
      const events = await prisma.outboxEvent.findMany({
        where: { tenantId, eventType: "crm.import.batch" },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        take: 1000,
      });
      const event = events.find((event) => {
        const batch = CrmImportBatchSchema.parse(JSON.parse(event.payloadJson));
        return !seen.has(event.id) && batch.jobId === jobId && batch.workspaceId === workspaceId;
      });
      if (!event) {
        console.log("Selected import job processed");
        return;
      }
      seen.add(event.id);
      await runner.run(tenantId, CrmImportBatchSchema.parse(JSON.parse(event.payloadJson)));
    }
    throw new Error("Too many import continuations");
  } finally {
    await app.close();
  }
}
main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Import driver failed");
  process.exitCode = 1;
});
