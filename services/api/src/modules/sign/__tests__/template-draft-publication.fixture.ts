import {
  ArchiveSignTemplateUseCase,
  AttachSignTemplateSourceUseCase,
  GetSignTemplateUseCase,
  ListSignTemplatesUseCase,
  PublishSignTemplateUseCase,
  ReadSignTemplateSourceUseCase,
  SaveSignTemplateUseCase,
} from "../application/use-cases";
import { type TemplateDraftAccessService } from "../application/services/template-draft-access.service";
import { type SignAccessService } from "../application/services/sign-access.service";
import { createGcsClient, GcsObjectStorageAdapter } from "@corely/storage";
import {
  PrismaFileRepoAdapter as BackgroundFiles,
  PrismaDocumentRepoAdapter as BackgroundDocuments,
} from "@corely/data";
import request from "supertest";
import { Test } from "@nestjs/testing";
import { SignTemplatesController } from "../adapters/http/sign-templates.controller";
import { AuthGuard } from "../../identity/adapters/http/auth.guard";
import { ProblemDetailsExceptionFilter } from "../../../shared/exceptions/problem-details.filter";
import { inspectTemplatePdf } from "../infrastructure/pdf/inspect-template-pdf";
import { createHash, randomUUID } from "node:crypto";
import { expect } from "vitest";
import { type PrismaService, PrismaUnitOfWork } from "@corely/data";
import { type signFixture } from "./sign-fixture";
import { type TenantEntitlementService } from "../../platform/public";
import { PrismaSignDraftRepository } from "../infrastructure/persistence/prisma-sign-draft.repository";
import { mockDeep } from "vitest-mock-extended";
import type { ObjectStoragePort } from "@corely/kernel";
import { PDFDocument } from "pdf-lib";
import { PrismaTemplateDocuments } from "../../documents/infrastructure/prisma/prisma-template-documents";
import { PrismaDocumentRepoAdapter } from "../../documents/infrastructure/prisma/prisma-document-repo.adapter";
import { PrismaFileRepoAdapter } from "../../documents/infrastructure/prisma/prisma-file-repo.adapter";

export const templateDraftBody = {
  expectedRevision: 0,
  title: "Synthetic template",
  layout: {
    schemaVersion: 1,
    document: { id: "original", sha256: "b".repeat(64), pageCount: 1 },
    roles: [{ id: "client", name: "Client" }],
    fields: [],
  },
};

export type TemplateDraftScenario = {
  db: PrismaService;
  f: Awaited<ReturnType<typeof signFixture>>;
  templateAccess: TemplateDraftAccessService;
  saveSignTemplate: SaveSignTemplateUseCase;
  access: SignAccessService;
  getSignTemplate: GetSignTemplateUseCase;
  listSignTemplates: ListSignTemplatesUseCase;
  archiveSignTemplate: ArchiveSignTemplateUseCase;
  entitlements: TenantEntitlementService;
};

export async function publishFixtureTemplate({
  db,
  f,
  templateAccess,
  saveSignTemplate,
  access,
  getSignTemplate,
  listSignTemplates,
  archiveSignTemplate,
}: TemplateDraftScenario) {
  const body = templateDraftBody;
  const objects = new Map<string, Buffer>();
  const host = process.env.SIGN_FIXTURE_STORAGE_URL;
  if (host && !/^http:\/\/127\.0\.0\.1:\d+$/.test(host)) {
    throw Error("Use a loopback storage emulator");
  }
  const actual = host
    ? new GcsObjectStorageAdapter(
        createGcsClient({
          projectId: "sign-fixture",
          apiEndpoint: process.env.SIGN_FIXTURE_STORAGE_URL,
        }),
        "sign-fixture"
      )
    : null;
  const storage = mockDeep<ObjectStoragePort>();
  storage.provider.mockReturnValue("gcs");
  storage.bucket.mockReturnValue("test");
  storage.putObject.mockImplementation(async ({ objectKey, bytes }) => {
    if (actual) {
      await actual.putObject({
        tenantId: f.tenantA,
        objectKey,
        contentType: "application/pdf",
        bytes,
      });
    }
    objects.set(objectKey, bytes);
    return { sizeBytes: bytes.length };
  });
  storage.getObject.mockImplementation(async ({ objectKey }) => {
    if (actual) {
      return actual.getObject({ tenantId: f.tenantA, objectKey });
    }
    const bytes = objects.get(objectKey);
    if (!bytes) {
      throw Error("missing");
    }
    return bytes;
  });
  const adapter = new PrismaTemplateDocuments(db, storage, { STORAGE_KEY_PREFIX: "test" });
  const attachSignTemplateSource = new AttachSignTemplateSourceUseCase(
    adapter,
    { pageCount: inspectTemplatePdf },
    templateAccess
  );
  const readSignTemplateSource = new ReadSignTemplateSourceUseCase(adapter, templateAccess);
  const pdf = await PDFDocument.create();
  const page = pdf.addPage();
  page.drawText("Sample consulting agreement", { x: 52, y: 760, size: 18 });
  page.drawText("For this demonstration, review the agreement and sign below.", {
    x: 52,
    y: 730,
    size: 11,
  });
  const bytes = Buffer.from(await pdf.save());
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const templateId = randomUUID();
  await saveSignTemplate.execute(f.ctx, templateId, randomUUID(), {
    ...body,
    layout: { ...body.layout, document: { ...body.layout.document, sha256 } },
  });
  expect((await readSignTemplateSource.execute(f.ctx, templateId)).base64).toBeNull();
  await expect(
    attachSignTemplateSource.execute(f.ctx, templateId, {
      base64: Buffer.from("%PDF-other").toString("base64"),
    })
  ).rejects.toThrow("differs");
  await attachSignTemplateSource.execute(f.ctx, templateId, {
    base64: bytes.toString("base64"),
  });
  await attachSignTemplateSource.execute(f.ctx, templateId, {
    base64: bytes.toString("base64"),
  });
  expect(objects.size).toBe(1);
  expect((await readSignTemplateSource.execute(f.ctx, templateId)).base64).toBe(
    bytes.toString("base64")
  );
  await expect(
    readSignTemplateSource.execute({ ...f.ctx, workspaceId: f.workspaceA2 }, templateId)
  ).rejects.toThrow("not found");
  const row = await db.file.findFirstOrThrow({ where: { sha256, tenantId: f.tenantA } });
  expect(await new PrismaDocumentRepoAdapter(db).findById(f.tenantA, row.documentId)).toBeNull();
  expect(await new PrismaFileRepoAdapter(db).findByIdGlobal(row.id)).toBeNull();
  expect(await new BackgroundFiles(db).findByIdGlobal(row.id)).toBeNull();
  expect(await new BackgroundDocuments(db).findById(f.tenantA, row.documentId)).toBeNull();
  const publisher = new PublishSignTemplateUseCase(
    access,
    new PrismaSignDraftRepository(db),
    adapter,
    { pageCount: inspectTemplatePdf },
    new PrismaUnitOfWork(db),
    f.audit,
    f.outbox
  );
  await expect(publisher.execute(f.ctx, templateId, { revision: 1 })).rejects.toThrow(
    "required signature"
  );
  const saved = await getSignTemplate.execute(f.ctx, templateId);
  const signature = {
    id: "signature",
    type: "signature",
    roleId: "client",
    documentId: "original",
    pageIndex: 0,
    required: true,
    rect: { x: 0.1, y: 0.2, width: 0.2, height: 0.05 },
  };
  await saveSignTemplate.execute(f.ctx, templateId, randomUUID(), {
    ...body,
    expectedRevision: 1,
    layout: { ...saved.layout, fields: [signature] },
  });
  const auth = f.auth;
  const harness = await Test.createTestingModule({
    controllers: [SignTemplatesController],
    providers: [
      { provide: ListSignTemplatesUseCase, useValue: listSignTemplates },
      { provide: GetSignTemplateUseCase, useValue: getSignTemplate },
      { provide: SaveSignTemplateUseCase, useValue: saveSignTemplate },
      { provide: ArchiveSignTemplateUseCase, useValue: archiveSignTemplate },
      { provide: AttachSignTemplateSourceUseCase, useValue: attachSignTemplateSource },
      { provide: ReadSignTemplateSourceUseCase, useValue: readSignTemplateSource },
      { provide: PublishSignTemplateUseCase, useValue: publisher },
      { provide: AuthGuard, useValue: auth },
    ],
  })
    .overrideGuard(AuthGuard)
    .useValue(auth)
    .compile();
  const app = harness.createNestApplication();
  app.useGlobalFilters(new ProblemDetailsExceptionFilter());
  await app.init();
  try {
    const endpoint = "/sign/templates/" + templateId;
    expect((await request(app.getHttpServer()).get(endpoint)).status).toBe(401);
    const res = await request(app.getHttpServer())
      .get(endpoint + "/source")
      .set("Authorization", "Bearer manager")
      .set("X-Workspace-Id", f.workspaceA);
    expect(res.status).toBe(200);
    expect(res.body.base64).toBe(bytes.toString("base64"));
    expect(res.headers["cache-control"]).toContain("no-store");
    const denied = await request(app.getHttpServer())
      .get(endpoint + "/source")
      .set("Authorization", "Bearer manager")
      .set("X-Workspace-Id", f.workspaceA2);
    expect(denied.status).toBe(404);
    const publication = await request(app.getHttpServer())
      .put(endpoint + "/versions/2")
      .set("Authorization", "Bearer manager")
      .set("X-Workspace-Id", f.workspaceA);
    expect(publication.status).toBe(200);
    expect(publication.body.canonicalSha256).toBe(sha256);
  } finally {
    await app.close();
  }
  const published = await publisher.execute(f.ctx, templateId, { revision: 2 });
  expect(published.canonicalSha256).toBe(sha256);
  await saveSignTemplate.execute(f.ctx, templateId, randomUUID(), {
    ...body,
    expectedRevision: 2,
    title: "Next draft",
  });
  expect(await publisher.execute(f.ctx, templateId, { revision: 2 })).toEqual(published);
  expect(await db.signTemplatePublication.count({ where: { templateId } })).toBe(1);
  return {
    objects,
    storage,
    adapter,
    attachSignTemplateSource,
    bytes,
    sha256,
    templateId,
    row,
    publisher,
    saved,
    signature,
  };
}
