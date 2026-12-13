import { randomUUID } from "node:crypto";
import type { Provider, Type } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { json } from "express";
import { StaffProfileSchema, type AppManifest } from "@corely/contracts";
import request from "supertest";
import { PrismaAuditAdapter, PrismaExtKvAdapter, type PrismaService } from "@corely/data";
import type { EnvService } from "@corely/config";
import type { AuditPort, ClockPort } from "@corely/kernel";
import { PrismaTenantFeatureOverrides } from "@/modules/platform-entitlements/infrastructure/prisma-tenant-feature-overrides.adapter";
import { ProblemDetailsExceptionFilter } from "../../../shared/exceptions/problem-details.filter";
import { EquipmentDocumentsAdapter } from "../../documents/infrastructure/prisma/equipment-documents.adapter";
import { PrivateEmailOriginalsAdapter } from "../../documents/infrastructure/prisma/private-email-originals.adapter";
import { FakeObjectStoragePort } from "../../documents/testkit/fakes/fake-object-storage";
import { AuthGuard } from "../../identity/adapters/http/auth.guard";
import { AuthorizeRequestContextUseCase } from "../../identity/application/use-cases/authorize-request-context.usecase";
import { GetWorkspacePermissionsUseCase } from "../../identity/public";
import { PrismaMembershipRepository } from "../../identity/infrastructure/adapters/prisma-membership-repository.adapter";
import { PrismaRolePermissionGrantRepository } from "../../identity/infrastructure/adapters/prisma-role-permission-grant-repository.adapter";
import { PrismaUserRepository } from "../../identity/infrastructure/adapters/prisma-user-repository.adapter";
import { ExtStaffRepositoryAdapter } from "../../people/infrastructure/ext-staff-repository.adapter";
import { peopleAppManifest } from "../../people/people.manifest";
import { StaffOperationsLookup } from "../../people/public";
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
import { CustodyController } from "../adapters/http/custody.controller";
import { EquipmentController } from "../adapters/http/equipment.controller";
import { AssetsAccessService } from "../application/assets-access.service";
import { AssetsCommandRunner } from "../application/assets-command-runner";
import { CustodyUseCase } from "../application/custody.usecase";
import { EquipmentUseCase } from "../application/equipment.usecase";
import { assetsAppManifest } from "../assets.manifest";
import { ExtAssetsRepositoryAdapter } from "../infrastructure/ext-assets-repository.adapter";

/** Only an explicitly named disposable database is accepted. */
export function assetsTestDatabase(): string | undefined {
  const url = process.env.ASSETS_TEST_DATABASE_URL;
  return url && /^postgres(?:ql)?:\/\/[^/]+\/assets_test_[a-z0-9_]+(?:\?.*)?$/.test(url)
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

const manage = [
  "assets.equipment.read",
  "assets.equipment.manage",
  "assets.custody.read",
  "assets.custody.manage",
  "assets.self.read",
];
const roleKeys = {
  manager: manage,
  viewer: ["assets.equipment.read"],
  /** Holds manage without read: every endpoint must still refuse. */
  writerOnly: ["assets.equipment.manage"],
  bystander: ["people.directory.read"],
  /** Sees custody but may not change it. */
  auditor: ["assets.equipment.read", "assets.custody.read"],
  /** Holds equipment; sees only their own items. */
  custodian: ["assets.self.read"],
  outsider: manage,
} as const;
export type AssetsActor = keyof typeof roleKeys;

export interface AssetsSendOptions {
  actor?: AssetsActor;
  workspaceId?: string;
  body?: object;
  key?: string;
}

/** The real collaborators, for features that build on the register. */
export interface AssetsFixtureParts {
  prisma: PrismaService;
  kv: PrismaExtKvAdapter;
  repo: ExtAssetsRepositoryAdapter;
  access: AssetsAccessService;
  runner: AssetsCommandRunner;
  staff: StaffOperationsLookup;
  memberships: PrismaMembershipRepository;
  authorizeWorkspace: AuthorizeWorkspaceUseCase;
  permissions: GetWorkspacePermissionsUseCase;
  entitlements: TenantEntitlementService;
  audit: AuditPort;
  clock: ClockPort;
}
export interface AssetsFixtureOptions {
  clock?: ClockPort;
  /** Additional apps, enabled for both tenants. */
  manifests?: AppManifest[];
  grants?: Partial<Record<AssetsActor, string[]>>;
  extend?: (parts: AssetsFixtureParts) => { controllers: Type[]; providers: Provider[] };
}

export async function assetsFixture(prisma: PrismaService, options: AssetsFixtureOptions = {}) {
  const clock = options.clock ?? { now: () => new Date("2026-12-12T10:00:00.000Z") };
  const tenantA = randomUUID(),
    tenantB = randomUUID(),
    workspaceA = randomUUID(),
    workspaceA2 = randomUUID(),
    workspaceB = randomUUID();
  const users = Object.fromEntries(
    Object.keys(roleKeys).map((actor) => [actor, randomUUID()])
  ) as Record<AssetsActor, string>;
  for (const [tenantId, workspaces, actors] of [
    [
      tenantA,
      [workspaceA, workspaceA2],
      ["manager", "viewer", "writerOnly", "bystander", "auditor", "custodian"],
    ],
    [tenantB, [workspaceB], ["outsider"]],
  ] as const) {
    await prisma.tenant.create({ data: { id: tenantId, name: "Assets test", slug: tenantId } });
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
        data: [...roleKeys[actor], ...(options.grants?.[actor] ?? [])].map((permissionKey) => ({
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
  const authorizeWorkspace = new AuthorizeWorkspaceUseCase(new PrismaWorkspaceRepository(prisma));
  const permissions = new GetWorkspacePermissionsUseCase(
    new PrismaRolePermissionGrantRepository(prisma),
    memberships,
    authorizeWorkspace
  );
  const audit = new PrismaAuditAdapter(prisma);
  const manifests = [peopleAppManifest, assetsAppManifest, ...(options.manifests ?? [])];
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
  const setEnabled = (tenantId: string, enabled: boolean, actorUserId = users.manager) =>
    retryWriteConflict(() =>
      entitlementService.updateAppEnablement(tenantId, "assets", enabled, actorUserId)
    );
  const setAppEnabled = (appId: string, tenantId: string, enabled: boolean) =>
    retryWriteConflict(() =>
      entitlementService.updateAppEnablement(tenantId, appId, enabled, users.manager)
    );
  const setPeopleEnabled = (tenantId: string, enabled: boolean) =>
    setAppEnabled("people", tenantId, enabled);
  for (const [tenantId, actorUserId] of [
    [tenantA, users.manager],
    [tenantB, users.outsider],
  ]) {
    await retryWriteConflict(() => enableApp.execute({ tenantId, actorUserId, appId: "people" }));
    await retryWriteConflict(() => enableApp.execute({ tenantId, actorUserId, appId: "assets" }));
    // Assets ships `defaultEnabled: false`; the tenant opts in explicitly.
    await setEnabled(tenantId, true, actorUserId);
    for (const { appId } of options.manifests ?? []) {
      await retryWriteConflict(() => enableApp.execute({ tenantId, actorUserId, appId }));
      await setAppEnabled(appId, tenantId, true);
    }
  }

  const kv = new PrismaExtKvAdapter(prisma);
  const repo = new ExtAssetsRepositoryAdapter(prisma, kv);
  const access = new AssetsAccessService(permissions, entitlements);
  const runner = new AssetsCommandRunner(repo, access);
  const objectStorage = new FakeObjectStoragePort();
  objectStorage.getObject = async ({ objectKey }) => {
    const object = objectStorage.objects.get(objectKey);
    if (!object) {
      throw new Error("Test document missing");
    }
    return object.bytes;
  };
  const env = { STORAGE_KEY_PREFIX: "" } as EnvService;
  const files = new EquipmentDocumentsAdapter(
    prisma,
    new PrivateEmailOriginalsAdapter(prisma, objectStorage, env),
    objectStorage,
    env
  );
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
  const equipment = new EquipmentUseCase(repo, access, runner, files, auditPort, clock);
  const staffRepo = new ExtStaffRepositoryAdapter(prisma, kv);
  const staff = new StaffOperationsLookup(staffRepo);
  const linkableRequests = new Set<string>();
  const requestLinkChecks: string[] = [];
  const custody = new CustodyUseCase(
    repo,
    access,
    runner,
    staff,
    {
      async isLinkable(requestId) {
        requestLinkChecks.push(requestId);
        return linkableRequests.has(requestId);
      },
    },
    auditPort,
    clock
  );
  async function addStaff(
    displayName: string,
    { tenantId = tenantA, workspaceId = workspaceA, accountId = null as string | null } = {}
  ) {
    const at = clock.now().toISOString();
    const profile = StaffProfileSchema.parse({
      id: randomUUID(),
      workspaceId,
      displayName,
      accountId,
      resourceId: null,
      version: 1,
      archivedAt: null,
      createdAt: at,
      updatedAt: at,
    });
    const scope = { tenantId, workspaceId };
    await staffRepo.transaction(scope, (tx) => staffRepo.save(scope, profile, tx));
    return profile.id;
  }
  async function archiveStaff(id: string) {
    const scope = { tenantId: tenantA, workspaceId: workspaceA };
    await staffRepo.transaction(scope, async (tx) => {
      const profile = await staffRepo.get(scope, id, tx);
      if (!profile) {
        throw new Error("Test staff missing");
      }
      await staffRepo.save(scope, { ...profile, archivedAt: clock.now().toISOString() }, tx);
    });
  }

  const tokens = Object.fromEntries(
    (Object.keys(users) as AssetsActor[]).map((actor) => [
      actor,
      { userId: users[actor], tenantId: actor === "outsider" ? tenantB : tenantA },
    ])
  ) as Record<AssetsActor, { userId: string; tenantId: string }>;
  const auth = new AuthGuard(
    {
      verifyAccessToken: async (token) =>
        token in tokens
          ? {
              ...tokens[token as AssetsActor],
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
    new AuthorizeRequestContextUseCase(
      memberships,
      authorizeWorkspace,
      new PrismaUserRepository(prisma)
    )
  );
  const extension = options.extend?.({
    prisma,
    kv,
    repo,
    access,
    runner,
    staff,
    memberships,
    authorizeWorkspace,
    permissions,
    entitlements,
    audit: auditPort,
    clock,
  });
  const module = await Test.createTestingModule({
    controllers: [CustodyController, EquipmentController, ...(extension?.controllers ?? [])],
    providers: [
      ...(extension?.providers ?? []),
      { provide: CustodyUseCase, useValue: custody },
      { provide: EquipmentUseCase, useValue: equipment },
      { provide: AuthGuard, useValue: auth },
    ],
  })
    .overrideGuard(AuthGuard)
    .useValue(auth)
    .compile();
  // The API accepts large JSON bodies (main.ts); size limits are enforced by the use case.
  const app = module.createNestApplication({ bodyParser: false });
  app.use(json({ limit: "5mb" }));
  app.useGlobalFilters(new ProblemDetailsExceptionFilter());
  await app.init();

  /** Paths below `/assets`. */
  const sendAssets = (
    method: "get" | "post" | "put" | "patch" | "delete",
    path: string,
    options: AssetsSendOptions = {}
  ) => {
    const actor = options.actor ?? "manager";
    const agent = request(app.getHttpServer());
    let call = agent[method](`/assets${path}`)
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
  /** Paths below `/assets/equipment`. */
  const send: typeof sendAssets = (method, path, options) =>
    sendAssets(method, `/equipment${path}`, options);

  async function cleanup() {
    await app.close();
    for (const tenantId of [tenantA, tenantB]) {
      await prisma.extKv.deleteMany({ where: { tenantId } });
      await prisma.auditLog.deleteMany({ where: { tenantId } });
      await prisma.outboxEvent.deleteMany({ where: { tenantId } });
      await prisma.file.deleteMany({ where: { tenantId } });
      await prisma.document.deleteMany({ where: { tenantId } });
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
    sendAssets,
    setEnabled,
    setPeopleEnabled,
    setAppEnabled,
    addStaff,
    archiveStaff,
    linkableRequests,
    requestLinkChecks,
    tenantA,
    tenantB,
    workspaceA,
    workspaceA2,
    workspaceB,
    users,
    objectStorage,
    /** Makes the next audit write fail inside the command transaction. */
    failNextAuditWrite() {
      failNextAudit = true;
    },
    cleanup,
  };
}
export type AssetsFixture = Awaited<ReturnType<typeof assetsFixture>>;
