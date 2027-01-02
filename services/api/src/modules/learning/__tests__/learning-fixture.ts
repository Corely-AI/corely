import { randomUUID } from "node:crypto";
import { Test } from "@nestjs/testing";
import { json } from "express";
import type { AppManifest } from "@corely/contracts";
import request from "supertest";
import {
  PrismaAuditAdapter,
  PrismaExtKvAdapter,
  PrismaOutboxAdapter,
  type PrismaService,
} from "@corely/data";
import type { AuditPort, ClockPort, UseCaseContext } from "@corely/kernel";
import { PrismaTenantFeatureOverrides } from "@/modules/platform-entitlements/infrastructure/prisma-tenant-feature-overrides.adapter";
import { ProblemDetailsExceptionFilter } from "../../../shared/exceptions/problem-details.filter";
import type { ProcedureDocuments } from "../../documents/public";
import { AuthGuard } from "../../identity/adapters/http/auth.guard";
import { AuthorizeRequestContextUseCase } from "../../identity/application/use-cases/authorize-request-context.usecase";
import {
  GetEffectivePermissionsUseCase,
  GetWorkspacePermissionsUseCase,
} from "../../identity/public";
import { PrismaMembershipRepository } from "../../identity/infrastructure/adapters/prisma-membership-repository.adapter";
import { PrismaRolePermissionGrantRepository } from "../../identity/infrastructure/adapters/prisma-role-permission-grant-repository.adapter";
import { PrismaUserRepository } from "../../identity/infrastructure/adapters/prisma-user-repository.adapter";
import { ProceduresUseCase } from "../../knowledge/application/procedures.usecase";
import { PublishedProcedureCatalogService } from "../../knowledge/application/published-procedure-catalog.service";
import { ExtProcedureRepository } from "../../knowledge/infrastructure/ext-procedure-repository.adapter";
import { knowledgeAppManifest } from "../../knowledge/knowledge.manifest";
import { DependencyResolverService } from "../../platform/application/services/dependency-resolver.service";
import { TenantEntitlementService } from "../../platform/application/services/tenant-entitlement.service";
import type { AppRegistryPort } from "../../platform/application/ports/app-registry.port";
import { EnableAppUseCase } from "../../platform/application/use-cases/enable-app.usecase";
import { PrismaTenantAppInstallRepositoryAdapter } from "../../platform/infrastructure/adapters/prisma-tenant-app-install-repository.adapter";
import { FeatureCatalogService } from "../../platform-entitlements/application/feature-catalog.service";
import { TenantEntitlementsService } from "../../platform-entitlements/application/tenant-entitlements.service";
import { TenantEntitlementsReadAdapter } from "../../platform-entitlements/adapters/tenant-entitlements-read.adapter";
import { AuthorizeWorkspaceUseCase } from "../../workspaces/public";
import { PrismaWorkspaceRepository } from "../../workspaces/infrastructure/adapters/prisma-workspace-repository.adapter";
import { TrainingPathsController } from "../adapters/http/training-paths.controller";
import { LearningAccessService } from "../application/learning-access.service";
import { LearningCommandRunner } from "../application/learning-command-runner";
import { TrainingPathsUseCase } from "../application/training-paths.usecase";
import { ExtLearningRepositoryAdapter } from "../infrastructure/ext-learning-repository.adapter";
import { learningAppManifest } from "../learning.manifest";

/** Only an explicitly named disposable database is accepted. */
export function learningTestDatabase(): string | undefined {
  const url = process.env.LEARNING_TEST_DATABASE_URL;
  return url && /^postgres(?:ql)?:\/\/[^/]+\/learning_test_[a-z0-9_]+(?:\?.*)?$/.test(url)
    ? url
    : undefined;
}

/** Entitlement changes run in SERIALIZABLE transactions; parallel test files retry conflicts. */
export async function retryWriteConflict<T>(action: () => Promise<T>, attempts = 5): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await action();
    } catch (error) {
      const message = String((error as Error)?.message ?? error);
      const conflict =
        (error as { code?: string })?.code === "P2034" ||
        message.includes("TransactionWriteConflict") ||
        message.includes("write conflict or a deadlock");
      if (!conflict || attempt >= attempts) {
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, 50 * attempt));
    }
  }
}

const manage = ["learning.paths.read", "learning.paths.manage"];
const knowledge = ["knowledge.read", "knowledge.manage"];
const roleKeys = {
  /** Training owner who also maintains Knowledge. */
  owner: [...manage, ...knowledge],
  /** A second training owner. */
  colleague: [...manage, "knowledge.read"],
  /** Training owner without Knowledge access. */
  ownerWithoutKnowledge: manage,
  reader: ["learning.paths.read", "knowledge.read"],
  /** Sees published paths but may not open Knowledge. */
  readerWithoutKnowledge: ["learning.paths.read"],
  /** Holds manage without read: every endpoint must still refuse. */
  writerOnly: ["learning.paths.manage", "knowledge.read"],
  bystander: ["knowledge.read"],
  outsider: [...manage, ...knowledge],
} as const;
export type LearningActor = keyof typeof roleKeys;

/** Response shapes read by the tests. */
export interface StepBody {
  id: string;
  kind: "procedure" | "link";
  procedureId?: string;
  title?: string | null;
  url?: string;
  available?: boolean;
  procedureVersion?: number | null;
}
export interface PathBody {
  id: string;
  version: number;
  name: string;
  description: string | null;
  ownerUserId: string;
  ownerName: string | null;
  status: string;
  steps: StepBody[];
  access: { canManage: boolean };
}

export interface LearningSendOptions {
  actor?: LearningActor;
  workspaceId?: string;
  body?: object;
  key?: string;
}

export interface LearningFixtureOptions {
  clock?: ClockPort;
  /** Additional apps, enabled for both tenants. */
  manifests?: AppManifest[];
}

export async function learningFixture(prisma: PrismaService, options: LearningFixtureOptions = {}) {
  const clock = options.clock ?? { now: () => new Date("2027-01-04T10:00:00.000Z") };
  const tenantA = randomUUID(),
    tenantB = randomUUID(),
    workspaceA = randomUUID(),
    workspaceA2 = randomUUID(),
    workspaceB = randomUUID();
  const users = Object.fromEntries(
    Object.keys(roleKeys).map((actor) => [actor, randomUUID()])
  ) as Record<LearningActor, string>;
  const tenantAActors = (Object.keys(roleKeys) as LearningActor[]).filter(
    (actor) => actor !== "outsider"
  );
  for (const [tenantId, workspaces, actors] of [
    [tenantA, [workspaceA, workspaceA2], tenantAActors],
    [tenantB, [workspaceB], ["outsider"]],
  ] as const) {
    await prisma.tenant.create({ data: { id: tenantId, name: "Learning test", slug: tenantId } });
    const legal = await prisma.legalEntity.create({
      data: {
        tenantId,
        kind: "COMPANY",
        legalName: "Synthetic company",
        countryCode: "DE",
        currency: "EUR",
      },
    });
    for (const id of workspaces) {
      await prisma.workspace.create({ data: { id, tenantId, legalEntityId: legal.id, name: id } });
    }
    for (const actor of actors) {
      const userId = users[actor];
      const roleId = randomUUID();
      await prisma.user.create({
        data: { id: userId, email: `${userId}@example.invalid`, name: actor, passwordHash: "x" },
      });
      await prisma.role.create({ data: { id: roleId, tenantId, name: actor } });
      await prisma.membership.create({ data: { tenantId, userId, roleId } });
      await prisma.rolePermissionGrant.createMany({
        data: roleKeys[actor].map((permissionKey) => ({
          tenantId,
          roleId,
          permissionKey,
          effect: "ALLOW" as const,
        })),
      });
      for (const workspaceId of workspaces) {
        await prisma.workspaceMembership.create({
          data: { workspaceId, userId, role: "MEMBER", status: "ACTIVE" },
        });
      }
    }
  }

  const memberships = new PrismaMembershipRepository(prisma);
  const grants = new PrismaRolePermissionGrantRepository(prisma);
  const userRepo = new PrismaUserRepository(prisma);
  const authorizeWorkspace = new AuthorizeWorkspaceUseCase(new PrismaWorkspaceRepository(prisma));
  const permissions = new GetWorkspacePermissionsUseCase(grants, memberships, authorizeWorkspace);
  const audit = new PrismaAuditAdapter(prisma);
  const manifests = [knowledgeAppManifest, learningAppManifest, ...(options.manifests ?? [])];
  const registry: AppRegistryPort = {
    get: (id) => manifests.find((manifest) => manifest.appId === id),
    list: () => manifests,
    findByCapability: (key) => manifests.filter((manifest) => manifest.capabilities?.includes(key)),
    has: (id) => manifests.some((manifest) => manifest.appId === id),
  };
  const catalog = new FeatureCatalogService(registry);
  catalog.compileCatalog();
  const appInstalls = new PrismaTenantAppInstallRepositoryAdapter(prisma);
  const enableApp = new EnableAppUseCase(
    registry,
    appInstalls,
    new DependencyResolverService(),
    audit,
    { newId: randomUUID }
  );
  const entitlementService = new TenantEntitlementsService(
    new PrismaTenantFeatureOverrides(prisma),
    catalog,
    enableApp,
    audit
  );
  const entitlements = new TenantEntitlementService(
    appInstalls,
    registry,
    new TenantEntitlementsReadAdapter(entitlementService)
  );
  const setAppEnabled = (appId: string, tenantId: string, enabled: boolean) =>
    retryWriteConflict(() =>
      entitlementService.updateAppEnablement(
        tenantId,
        appId,
        enabled,
        tenantId === tenantB ? users.outsider : users.owner
      )
    );
  const setEnabled = (tenantId: string, enabled: boolean) =>
    setAppEnabled("learning", tenantId, enabled);
  for (const [tenantId, actorUserId] of [
    [tenantA, users.owner],
    [tenantB, users.outsider],
  ]) {
    for (const { appId } of manifests) {
      await retryWriteConflict(() => enableApp.execute({ tenantId, actorUserId, appId }));
      // Learning ships `defaultEnabled: false`; the tenant opts in explicitly.
      await setAppEnabled(appId, tenantId, true);
    }
  }

  const kv = new PrismaExtKvAdapter(prisma);
  const repo = new ExtLearningRepositoryAdapter(prisma, kv);
  const access = new LearningAccessService(permissions, entitlements);
  const runner = new LearningCommandRunner(repo, access);
  let failNextAudit = false;
  const auditPort: AuditPort = {
    async log(entry, tx) {
      if (failNextAudit) {
        failNextAudit = false;
        throw new Error("Synthetic audit failure");
      }
      await audit.log(entry, tx);
    },
  };

  // The real Knowledge owner, so path steps are checked against real publication state.
  const procedureRepo = new ExtProcedureRepository(prisma, kv);
  const procedures = new ProceduresUseCase(
    procedureRepo,
    {} as ProcedureDocuments,
    new GetEffectivePermissionsUseCase(grants, memberships, authorizeWorkspace, userRepo),
    entitlements,
    userRepo,
    audit,
    new PrismaOutboxAdapter(prisma)
  );
  const procedureCatalog = new PublishedProcedureCatalogService(procedures, procedureRepo);
  const paths = new TrainingPathsUseCase(
    repo,
    access,
    runner,
    procedureCatalog,
    userRepo,
    auditPort,
    clock
  );

  const contextOf = (actor: LearningActor, workspaceId?: string): UseCaseContext => ({
    tenantId: actor === "outsider" ? tenantB : tenantA,
    workspaceId: workspaceId ?? (actor === "outsider" ? workspaceB : workspaceA),
    userId: users[actor],
  });
  type Revision = { id: string; revision: number };
  const procedureFields = (title: string) => ({
    title,
    reviewDate: "2027-12-31",
    content: { kind: "page", text: `${title}: synthetic procedure text.` },
  });
  /** A Knowledge draft that was never published. */
  async function draftProcedure(title: string, actor: LearningActor = "owner") {
    const created = (await procedures.command(
      "create",
      undefined,
      procedureFields(title),
      randomUUID(),
      contextOf(actor)
    )) as Revision;
    return created;
  }
  /** A published Knowledge procedure (version 1). */
  async function publishedProcedure(title: string, actor: LearningActor = "owner") {
    const draft = await draftProcedure(title, actor);
    await procedures.command(
      "publish",
      draft.id,
      { revision: draft.revision },
      randomUUID(),
      contextOf(actor)
    );
    return draft.id;
  }
  /** Edits and publishes again: the published version goes up by one. */
  async function republishProcedure(id: string, title: string, actor: LearningActor = "owner") {
    const ctx = contextOf(actor);
    const current = (await procedures.detail(id, ctx)) as Revision;
    const edited = (await procedures.command(
      "edit",
      id,
      { ...procedureFields(title), revision: current.revision },
      randomUUID(),
      ctx
    )) as Revision;
    await procedures.command("publish", id, { revision: edited.revision }, randomUUID(), ctx);
  }
  async function archiveProcedure(id: string, actor: LearningActor = "owner") {
    const ctx = contextOf(actor);
    const current = (await procedures.detail(id, ctx)) as Revision;
    await procedures.command("archive", id, { revision: current.revision }, randomUUID(), ctx);
  }

  const tokens = Object.fromEntries(
    (Object.keys(users) as LearningActor[]).map((actor) => [
      actor,
      { userId: users[actor], tenantId: actor === "outsider" ? tenantB : tenantA },
    ])
  ) as Record<LearningActor, { userId: string; tenantId: string }>;
  const auth = new AuthGuard(
    {
      verifyAccessToken: async (token) =>
        token in tokens
          ? {
              ...tokens[token as LearningActor],
              roleIds: ["stale-admin"],
              email: "test@example.invalid",
              iat: 0,
              exp: 9999999999,
            }
          : null,
      generateAccessToken: () => "unused",
      generateRefreshToken: () => "unused",
      getExpirationTimes: () => ({ accessTokenExpiresIn: "1h", refreshTokenExpiresInMs: 3600000 }),
    },
    new AuthorizeRequestContextUseCase(memberships, authorizeWorkspace, userRepo)
  );
  const module = await Test.createTestingModule({
    controllers: [TrainingPathsController],
    providers: [
      { provide: TrainingPathsUseCase, useValue: paths },
      { provide: AuthGuard, useValue: auth },
    ],
  })
    .overrideGuard(AuthGuard)
    .useValue(auth)
    .compile();
  const app = module.createNestApplication({ bodyParser: false });
  app.use(json({ limit: "5mb" }));
  app.useGlobalFilters(new ProblemDetailsExceptionFilter());
  await app.init();

  /** Paths below `/learning`. */
  const send = (
    method: "get" | "post" | "patch",
    path: string,
    options: LearningSendOptions = {}
  ) => {
    const actor = options.actor ?? "owner";
    const agent = request(app.getHttpServer());
    let call = agent[method](`/learning${path}`)
      .set("Authorization", `Bearer ${actor}`)
      .set(
        "x-workspace-id",
        options.workspaceId ?? (actor === "outsider" ? workspaceB : workspaceA)
      );
    if (method !== "get") {
      call = call.set("Idempotency-Key", options.key ?? randomUUID()).send(options.body ?? {});
    }
    return call;
  };

  async function cleanup() {
    await app.close();
    for (const tenantId of [tenantA, tenantB]) {
      await prisma.extKv.deleteMany({ where: { tenantId } });
      await prisma.auditLog.deleteMany({ where: { tenantId } });
      await prisma.outboxEvent.deleteMany({ where: { tenantId } });
      await prisma.workspace.deleteMany({ where: { tenantId } });
      await prisma.legalEntity.deleteMany({ where: { tenantId } });
      await prisma.tenant.delete({ where: { id: tenantId } });
    }
    await prisma.user.deleteMany({ where: { id: { in: Object.values(users) } } });
  }

  return {
    app,
    prisma,
    repo,
    send,
    setEnabled,
    setAppEnabled,
    draftProcedure,
    publishedProcedure,
    republishProcedure,
    archiveProcedure,
    tenantA,
    tenantB,
    workspaceA,
    workspaceA2,
    workspaceB,
    users,
    /** Makes the next audit write fail inside the command transaction. */
    failNextAuditWrite() {
      failNextAudit = true;
    },
    cleanup,
  };
}
export type LearningFixture = Awaited<ReturnType<typeof learningFixture>>;
