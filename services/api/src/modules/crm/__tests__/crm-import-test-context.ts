import { expect, vi } from "vitest";
import { createTestDb, stopSharedContainer, type PostgresTestDb } from "@corely/testkit";
import { PrismaService } from "@corely/data";
import { GcsObjectStorageAdapter } from "@corely/storage";
import { Test, type TestingModule, type TestingModuleBuilder } from "@nestjs/testing";
import type { INestApplication, RawBodyRequest, Type } from "@nestjs/common";
import request from "supertest";
import { json, type Request } from "express";
import {
  CrmImportBatchSchema,
  CrmImportJobSchema,
  type CrmImportMapping,
  type CrmImportDestination,
} from "@corely/contracts";
import { CrmModule } from "../crm.module";
import { CrmImportRunnerService } from "../application/services/crm-import-runner.service";
import { AI_TEXT_PORT } from "../../../shared/ai/ai-text.port";
import { ProblemDetailsExceptionFilter } from "../../../shared/exceptions/problem-details.filter";
import { SignUpUseCase } from "../../identity/application/use-cases/sign-up.usecase";
import { buildSignUpInput } from "../../identity/testkit/builders/build-signup-input";
import { TenantEntitlementsService } from "../../platform-entitlements";
import { CreateWorkspaceUseCase } from "../../workspaces/application/use-cases/create-workspace.usecase";
import { FakeObjectStoragePort } from "../../documents/testkit/fakes/fake-object-storage";
export class ImportStorage extends FakeObjectStoragePort {
  async getObject(input: { tenantId: string; objectKey: string; maxBytes?: number }) {
    const bytes = this.objects.get(input.objectKey)?.bytes;
    if (!bytes || bytes.length > (input.maxBytes ?? Infinity)) {
      throw new Error("Missing synthetic object");
    }
    return bytes;
  }
  async deleteObjectsByPrefix(input: { tenantId: string; prefix: string }) {
    for (const key of this.objects.keys()) {
      if (key.startsWith(input.prefix)) {
        this.objects.delete(key);
      }
    }
  }
}
export async function createImportTestContext(
  extraImports: Type<unknown>[] = [],
  /** Extra provider overrides, for example a fake external provider. */
  configure: (builder: TestingModuleBuilder) => TestingModuleBuilder = (builder) => builder
) {
  const db: PostgresTestDb = await createTestDb(),
    storage = new ImportStorage();
  const module: TestingModule = await configure(
    Test.createTestingModule({
      imports: [CrmModule, ...extraImports],
    })
      .overrideProvider(PrismaService)
      .useValue(db.client)
      .overrideProvider(AI_TEXT_PORT)
      .useValue({ generateText: vi.fn() })
      .overrideProvider(GcsObjectStorageAdapter)
      .useValue(storage)
  ).compile();
  const app: INestApplication = module.createNestApplication({ bodyParser: false });
  app.use(
    json({
      limit: "10mb",
      verify: (req, _res, body) => {
        if (req.url === "/crm-mail/webhooks/resend") {
          (req as RawBodyRequest<Request>).rawBody = body;
        }
      },
    })
  );
  app.useGlobalFilters(new ProblemDetailsExceptionFilter());
  await app.init();
  const api = request(app.getHttpServer()),
    runner = module.get(CrmImportRunnerService);
  async function org(label: string) {
    const owner = await module
      .get(SignUpUseCase)
      .execute(buildSignUpInput({ email: label + "@example.test", idempotencyKey: label }));
    await module
      .get(TenantEntitlementsService)
      .updateAppEnablement(owner.tenantId, "crm", true, owner.userId);
    const { workspace } = await module
      .get(CreateWorkspaceUseCase)
      .execute({ tenantId: owner.tenantId, userId: owner.userId, name: label, kind: "COMPANY" });
    return {
      ...owner,
      workspaceId: workspace.id,
      auth: { Authorization: "Bearer " + owner.accessToken, "X-Workspace-Id": workspace.id },
    };
  }
  async function upload(
    auth: Record<string, string>,
    csv: string,
    destination: CrmImportDestination = "PEOPLE",
    key = "source"
  ) {
    const response = await api
      .post("/crm/imports")
      .set(auth)
      .send({
        destination,
        fileName: "source.csv",
        base64: Buffer.from(csv, "utf8").toString("base64"),
        idempotencyKey: key,
      })
      .expect(201);
    return CrmImportJobSchema.parse(response.body);
  }
  async function job(auth: Record<string, string>, id: string) {
    return CrmImportJobSchema.parse(
      (
        await api
          .get("/crm/imports/" + id)
          .set(auth)
          .expect(200)
      ).body
    );
  }
  async function drain(tenantId: string, id: string) {
    const seen = new Set<string>();
    for (let iteration = 0; iteration < 100; iteration++) {
      const events = await db.client.outboxEvent.findMany({
        where: { tenantId, eventType: "crm.import.batch" },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      });
      const next = events.find(
        (event) =>
          !seen.has(event.id) &&
          CrmImportBatchSchema.parse(JSON.parse(event.payloadJson)).jobId === id
      );
      if (!next) {
        return;
      }
      seen.add(next.id);
      await runner.run(tenantId, CrmImportBatchSchema.parse(JSON.parse(next.payloadJson)));
    }
    throw new Error("Import generated too many continuation events");
  }
  async function preview(
    owner: Awaited<ReturnType<typeof org>>,
    id: string,
    mapping: CrmImportMapping,
    key = "mapping"
  ) {
    await api
      .post("/crm/imports/" + id + "/preview")
      .set(owner.auth)
      .send({ mapping, idempotencyKey: key })
      .expect(201);
    await drain(owner.tenantId, id);
    return job(owner.auth, id);
  }
  async function apply(owner: Awaited<ReturnType<typeof org>>, id: string) {
    const current = await job(owner.auth, id);
    expect(current.status).toBe("READY");
    await api
      .post("/crm/imports/" + id + "/confirm")
      .set(owner.auth)
      .send({ previewToken: current.previewToken, confirmed: true, idempotencyKey: "confirm" })
      .expect(201);
    await drain(owner.tenantId, id);
    return job(owner.auth, id);
  }
  return {
    db,
    module,
    app,
    api,
    runner,
    storage,
    org,
    upload,
    job,
    drain,
    preview,
    apply,
    async close() {
      await app.close();
      await db.down();
      await stopSharedContainer();
    },
  };
}
export type ImportTestContext = Awaited<ReturnType<typeof createImportTestContext>>;
