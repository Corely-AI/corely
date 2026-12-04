import { PrismaTenantFeatureOverrides } from "@/modules/platform-entitlements/infrastructure/prisma-tenant-feature-overrides.adapter";
import {
  ArchiveSignTemplateUseCase,
  GetSignTemplateUseCase,
  ListSignTemplatesUseCase,
  SaveSignTemplateUseCase,
} from "../application/use-cases";
import { TemplateDraftAccessService } from "../application/services/template-draft-access.service";
import { TemplateRevisionWriter } from "../application/services/template-revision-writer.service";
import { SignAccessService } from "../application/services/sign-access.service";
import { randomUUID } from "node:crypto";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { PrismaService, PrismaUnitOfWork } from "@corely/data";
import { signFixture } from "./sign-fixture";
import { FeatureCatalogService } from "../../platform-entitlements/application/feature-catalog.service";
import { TenantEntitlementsService } from "../../platform-entitlements/application/tenant-entitlements.service";
import { TenantEntitlementsReadAdapter } from "../../platform-entitlements/adapters/tenant-entitlements-read.adapter";
import { TenantEntitlementService } from "../../platform/public";
import { EnableAppUseCase } from "../../platform/application/use-cases/enable-app.usecase";
import { DependencyResolverService } from "../../platform/application/services/dependency-resolver.service";
import { PrismaSignDraftRepository } from "../infrastructure/persistence/prisma-sign-draft.repository";
import { signAppManifest } from "../sign.manifest";
import { publishFixtureTemplate, templateDraftBody } from "./template-draft-publication.fixture";
import { completeFixtureCeremony } from "./template-draft-ceremony.fixture";
import { verifyFixtureArtifacts } from "./template-draft-artifacts.fixture";
const url = process.env.SIGN_TEST_DATABASE_URL;
describe.skipIf(!url || !/^postgresql:\/\/[^/]+\/sign_test_[a-z0-9_]+$/.test(url))(
  "workspace template drafts (PostgreSQL)",
  () => {
    let db: PrismaService,
      f: Awaited<ReturnType<typeof signFixture>>,
      listSignTemplates: ListSignTemplatesUseCase,
      getSignTemplate: GetSignTemplateUseCase,
      saveSignTemplate: SaveSignTemplateUseCase,
      archiveSignTemplate: ArchiveSignTemplateUseCase,
      templateAccess: TemplateDraftAccessService,
      access: SignAccessService,
      settings: TenantEntitlementsService,
      entitlements: TenantEntitlementService;
    const id = randomUUID();
    const body = templateDraftBody;
    beforeAll(async () => {
      process.env.DATABASE_URL = url;
      db = new PrismaService();
      f = await signFixture(db);
      const registry = {
        list: () => [signAppManifest],
        get: (key: string) => (key === "sign" ? signAppManifest : undefined),
        has: (key: string) => key === "sign",
        findByCapability: () => [signAppManifest],
      };
      const catalog = new FeatureCatalogService(registry);
      catalog.compileCatalog();
      const installer = new EnableAppUseCase(
        registry,
        f.appInstalls,
        new DependencyResolverService(),
        f.audit,
        { newId: randomUUID }
      );
      settings = new TenantEntitlementsService(
        new PrismaTenantFeatureOverrides(db),
        catalog,
        installer,
        f.audit
      );
      entitlements = new TenantEntitlementService(
        f.appInstalls,
        registry,
        new TenantEntitlementsReadAdapter(settings)
      );
      access = new SignAccessService(f.permissions, entitlements);
      const drafts = new PrismaSignDraftRepository(db);
      templateAccess = new TemplateDraftAccessService(drafts, access);
      const revisions = new TemplateRevisionWriter(
        drafts,
        access,
        new PrismaUnitOfWork(db),
        f.audit,
        f.outbox
      );
      listSignTemplates = new ListSignTemplatesUseCase(drafts, access);
      getSignTemplate = new GetSignTemplateUseCase(templateAccess);
      saveSignTemplate = new SaveSignTemplateUseCase(revisions);
      archiveSignTemplate = new ArchiveSignTemplateUseCase(revisions);
      await db.rolePermissionGrant.create({
        data: {
          tenantId: f.tenantA,
          roleId: f.managerRole,
          permissionKey: "sign.templates.manage",
          effect: "ALLOW",
        },
      });
      await settings.updateAppEnablement(f.tenantA, "sign", true, f.manager);
    }, 30000);
    afterAll(async () => {
      if (f) {
        await db.coachingEngagement.deleteMany({ where: { tenantId: f.tenantA } });
        await db.coachingOffer.deleteMany({ where: { tenantId: f.tenantA } });
        await db.signReminder.deleteMany({ where: { tenantId: f.tenantA } });
        await db.signCeremonyRecipient.deleteMany({ where: { tenantId: f.tenantA } });
        await db.signCeremony.deleteMany({ where: { tenantId: f.tenantA } });
        await db.signRequestDraft.deleteMany({ where: { tenantId: f.tenantA } });
        await db.signTemplatePublication.deleteMany({ where: { tenantId: f.tenantA } });
        await db.document.deleteMany({
          where: { tenantId: f.tenantA, id: { startsWith: "sign-private-" } },
        });
        await db.signTemplateRevision.deleteMany({ where: { tenantId: f.tenantA } });
        await f.cleanup();
      }
      await db?.onModuleDestroy();
    });
    it("commits one revision, audit and event on a concurrent duplicate, rejects mismatching retries", async () => {
      const key = randomUUID();
      const result = await Promise.all([
        saveSignTemplate.execute(f.ctx, id, key, body),
        saveSignTemplate.execute(f.ctx, id, key, body),
      ]);
      expect(result[0]).toEqual(result[1]);
      expect(result[0].revision).toBe(1);
      await expect(
        saveSignTemplate.execute(f.ctx, id, key, { ...body, title: "Changed" })
      ).rejects.toThrow(/different changes/);
      expect(await db.signTemplateRevision.count({ where: { templateId: id } })).toBe(1);
      expect(await db.auditLog.count({ where: { tenantId: f.tenantA, entityId: id } })).toBe(1);
      expect(
        await db.outboxEvent.count({
          where: { tenantId: f.tenantA, eventType: "sign.template.draft_saved.v1" },
        })
      ).toBe(1);
      expect((await listSignTemplates.execute(f.ctx)).items[0]).toEqual({
        archived: false,
        templateId: id,
        title: body.title,
        revision: 1,
      });
    });
    it("keeps the preceding revision when concurrent edits race", async () => {
      const results = await Promise.allSettled(
        ["First", "Second"].map((title) =>
          saveSignTemplate.execute(f.ctx, id, randomUUID(), { ...body, expectedRevision: 1, title })
        )
      );
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect((await getSignTemplate.execute(f.ctx, id)).revision).toBe(2);
      expect(
        (await db.signTemplateRevision.findFirst({ where: { templateId: id, revision: 1 } }))?.title
      ).toBe(body.title);
    });
    it(
      "round-trips exact original bytes, excludes generic downloads and detects changed storage",
      async () => {
        const scenario = {
          db,
          f,
          templateAccess,
          saveSignTemplate,
          access,
          getSignTemplate,
          listSignTemplates,
          archiveSignTemplate,
          entitlements,
        };
        const publication = await publishFixtureTemplate(scenario);
        const ceremony = await completeFixtureCeremony(scenario, publication);
        await verifyFixtureArtifacts(scenario, publication, ceremony);
      },
      process.env.SIGN_RUN_BROWSER === "1" ? 200000 : 30000
    );
    it("isolates workspaces, rechecks membership, permissions and app enablement", async () => {
      const other = { ...f.ctx, workspaceId: f.workspaceA2 };
      expect((await listSignTemplates.execute(other)).items).toEqual([]);
      await expect(getSignTemplate.execute(other, id)).rejects.toThrow(/not found/);
      await expect(
        getSignTemplate.execute({ ...f.ctx, workspaceId: f.workspaceB }, id)
      ).rejects.toThrow();
      await expect(
        saveSignTemplate.execute({ ...f.ctx, userId: f.staff }, id, randomUUID(), body)
      ).rejects.toThrow(/denied/);
      await expect(
        getSignTemplate.execute(
          { ...f.ctx, userId: f.outsider, tenantId: f.tenantB, workspaceId: f.workspaceB },
          id
        )
      ).rejects.toThrow();
      await settings.updateAppEnablement(f.tenantA, "sign", false, f.manager);
      await expect(getSignTemplate.execute(f.ctx, id)).rejects.toThrow(/denied/);
    });
  }
);
