import { randomUUID } from "node:crypto";
import type { Provider, Type } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { StaffProfileSchema, type AppManifest, type InitiativeView } from "@corely/contracts";
import { PrismaAuditAdapter, PrismaExtKvAdapter, type PrismaService } from "@corely/data";
import type { AuditPort } from "@corely/kernel";
import { PrismaTenantFeatureOverrides } from "@/modules/platform-entitlements/infrastructure/prisma-tenant-feature-overrides.adapter";
import { ProblemDetailsExceptionFilter } from "../../../shared/exceptions/problem-details.filter";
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
import { InitiativesController } from "../adapters/http/initiatives.controller";
import { InitiativesAccessService } from "../application/initiatives-access.service";
import { InitiativesCommandRunner } from "../application/initiatives-command-runner";
import { InitiativesUseCase } from "../application/initiatives.usecase";
import { ExtInitiativesRepositoryAdapter } from "../infrastructure/ext-initiatives-repository.adapter";
import { initiativesAppManifest } from "../initiatives.manifest";

/** Only an explicitly named disposable database is accepted. */
export function initiativesTestDatabase(): string | undefined {
  const url = process.env.INITIATIVES_TEST_DATABASE_URL;
  return url && /^postgres(?:ql)?:\/\/[^/]+\/initiatives_test_[a-z0-9_]+(?:\?.*)?$/.test(url)
    ? url
    : undefined;
}

/** Entitlement changes run in SERIALIZABLE transactions; parallel test files retry conflicts. */
async function retryWriteConflict<T>(action: () => Promise<T>, attempts = 5): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await action();
    } catch (error) {
      const message = String((error as Error)?.message ?? error);
      const conflict =
        (error as { code?: string })?.code === "P2034" ||
        /TransactionWriteConflict|write conflict or a deadlock/.test(message);
      if (!conflict || attempt >= attempts) {
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, 50 * attempt));
    }
  }
}

const roleKeys = {
  manager: ["initiatives.read", "initiatives.manage"],
  /** A second manager, for tests that vary other permissions. */
  coordinator: ["initiatives.read", "initiatives.manage"],
  /** Linked to the staff profile that tests add as a member. */
  member: ["initiatives.read"],
  /** May open the app but belongs to no initiative. */
  stranger: ["initiatives.read"],
  /** Holds manage without read: every endpoint must still refuse. */
  writerOnly: ["initiatives.manage"],
  bystander: ["people.directory.read"],
  outsider: ["initiatives.read", "initiatives.manage"],
} as const;
export type InitiativesActor = keyof typeof roleKeys;
const actorsOfA = Object.keys(roleKeys).filter(
  (actor) => actor !== "outsider"
) as InitiativesActor[];

export interface InitiativesSendOptions {
  actor?: InitiativesActor;
  workspaceId?: string;
  body?: object;
  key?: string;
}

/** The real collaborators, for features that build on the register. */
export interface InitiativesFixtureParts {
  prisma: PrismaService;
  kv: PrismaExtKvAdapter;
  repo: ExtInitiativesRepositoryAdapter;
  access: InitiativesAccessService;
  runner: InitiativesCommandRunner;
  initiatives: InitiativesUseCase;
  staff: StaffOperationsLookup;
  memberships: PrismaMembershipRepository;
  authorizeWorkspace: AuthorizeWorkspaceUseCase;
  permissions: GetWorkspacePermissionsUseCase;
  entitlements: TenantEntitlementService;
  audit: AuditPort;
  clock: { now(): Date };
}
export interface InitiativesFixtureOptions {
  /** Additional apps, enabled for both tenants. */
  manifests?: AppManifest[];
  grants?: Partial<Record<InitiativesActor, string[]>>;
  extend?: (parts: InitiativesFixtureParts) => { controllers: Type[]; providers: Provider[] };
}

export async function initiativesFixture(
  prisma: PrismaService,
  options: InitiativesFixtureOptions = {}
) {
  const clock = { now: () => new Date("2027-01-04T10:00:00.000Z") };
  const tenantA = randomUUID(),
    tenantB = randomUUID(),
    workspaceA = randomUUID(),
    workspaceA2 = randomUUID(),
    workspaceB = randomUUID();
  const users = Object.fromEntries(
    Object.keys(roleKeys).map((actor) => [actor, randomUUID()])
  ) as Record<InitiativesActor, string>;
  for (const [tenantId, workspaces, actors] of [
    [tenantA, [workspaceA, workspaceA2], actorsOfA],
    [tenantB, [workspaceB], ["outsider"] as InitiativesActor[]],
  ] as const) {
    await prisma.tenant.create({
      data: { id: tenantId, name: "Initiatives test", slug: tenantId },
    });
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
  const manifests = [peopleAppManifest, initiativesAppManifest, ...(options.manifests ?? [])];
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
  const setAppEnabled = (appId: string, enabled: boolean, tenantId: string = tenantA) =>
    retryWriteConflict(() =>
      entitlementService.updateAppEnablement(tenantId, appId, enabled, users.manager)
    );
  for (const [tenantId, actorUserId] of [
    [tenantA, users.manager],
    [tenantB, users.outsider],
  ]) {
    for (const { appId } of manifests) {
      await retryWriteConflict(() => enableApp.execute({ tenantId, actorUserId, appId }));
      // Initiatives ships `defaultEnabled: false`; the tenant opts in explicitly.
      await setAppEnabled(appId, true, tenantId);
    }
  }

  const kv = new PrismaExtKvAdapter(prisma);
  const staffRepo = new ExtStaffRepositoryAdapter(prisma, kv);
  const staff = new StaffOperationsLookup(staffRepo);
  const repo = new ExtInitiativesRepositoryAdapter(prisma, kv);
  const access = new InitiativesAccessService(permissions, entitlements, staff);
  const runner = new InitiativesCommandRunner(repo, access);
  let failingAudit: string | null = null;
  const auditPort: AuditPort = {
    async log(entry, tx) {
      if (failingAudit !== null && entry.action.startsWith(failingAudit)) {
        failingAudit = null;
        throw new Error("Synthetic audit failure");
      }
      await audit.log(entry, tx);
    },
  };
  const initiatives = new InitiativesUseCase(repo, access, runner, staff, auditPort, clock);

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

  const auth = new AuthGuard(
    {
      verifyAccessToken: async (token) =>
        token in users
          ? {
              userId: users[token as InitiativesActor],
              tenantId: token === "outsider" ? tenantB : tenantA,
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
    initiatives,
    staff,
    memberships,
    authorizeWorkspace,
    permissions,
    entitlements,
    audit: auditPort,
    clock,
  });
  const module = await Test.createTestingModule({
    controllers: [InitiativesController, ...(extension?.controllers ?? [])],
    providers: [
      ...(extension?.providers ?? []),
      { provide: InitiativesUseCase, useValue: initiatives },
      { provide: AuthGuard, useValue: auth },
    ],
  })
    .overrideGuard(AuthGuard)
    .useValue(auth)
    .compile();
  const app = module.createNestApplication();
  app.useGlobalFilters(new ProblemDetailsExceptionFilter());
  await app.init();

  /** Sends to any API path as the actor, in their workspace unless another one is given. */
  const sendTo = (
    method: "get" | "post" | "patch" | "delete",
    path: string,
    { actor = "manager", workspaceId, body, key }: InitiativesSendOptions = {}
  ) => {
    const agent = request(app.getHttpServer());
    const call = agent[method](path)
      .set("Authorization", `Bearer ${actor}`)
      .set("x-workspace-id", workspaceId ?? (actor === "outsider" ? workspaceB : workspaceA));
    return method === "get"
      ? call
      : call.set("Idempotency-Key", key ?? randomUUID()).send(body ?? {});
  };
  /** Paths below `/initiatives`. */
  const send: typeof sendTo = (method, path, sendOptions) =>
    sendTo(method, `/initiatives${path}`, sendOptions);

  async function create(body: object, sendOptions: InitiativesSendOptions = {}) {
    const response = await send("post", "", { ...sendOptions, body });
    if (response.status !== 201) {
      throw new Error(`Initiative not created: ${response.status} ${response.text}`);
    }
    return response.body as InitiativeView;
  }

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
    prisma,
    repo,
    send,
    sendTo,
    create,
    setAppEnabled,
    addStaff,
    archiveStaff,
    tenantA,
    tenantB,
    workspaceA,
    workspaceA2,
    workspaceB,
    users,
    /** Makes the next audit write, optionally of one action, fail inside its transaction. */
    failNextAuditWrite(action = "") {
      failingAudit = action;
    },
    cleanup,
  };
}
export type InitiativesFixture = Awaited<ReturnType<typeof initiativesFixture>>;
