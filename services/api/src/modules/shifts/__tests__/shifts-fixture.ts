import { randomUUID } from "node:crypto";
import { Test } from "@nestjs/testing";
import {
  PrismaAuditAdapter,
  PrismaExtKvAdapter,
  PrismaOutboxAdapter,
  type PrismaService,
} from "@corely/data";
import { StaffProfileSchema } from "@corely/contracts";
import type { ClockPort, OutboxPort, UseCaseContext } from "@corely/kernel";
import { PrismaTenantFeatureOverrides } from "@/modules/platform-entitlements/infrastructure/prisma-tenant-feature-overrides.adapter";
import { ProblemDetailsExceptionFilter } from "../../../shared/exceptions/problem-details.filter";
import { AuthGuard } from "../../identity/adapters/http/auth.guard";
import { AuthorizeRequestContextUseCase } from "../../identity/application/use-cases/authorize-request-context.usecase";
import { GetWorkspacePermissionsUseCase } from "../../identity/public";
import { PrismaMembershipRepository } from "../../identity/infrastructure/adapters/prisma-membership-repository.adapter";
import { PrismaRolePermissionGrantRepository } from "../../identity/infrastructure/adapters/prisma-role-permission-grant-repository.adapter";
import { PrismaUserRepository } from "../../identity/infrastructure/adapters/prisma-user-repository.adapter";
import { StaffOperationsLookup, StaffShiftAvailabilityLookup } from "../../people/public";
import { ExtStaffRepositoryAdapter } from "../../people/infrastructure/ext-staff-repository.adapter";
import { ExtStaffAbsenceAdapter } from "../../people/infrastructure/ext-staff-absence.adapter";
import { ExtStaffAvailabilityAdapter } from "../../people/infrastructure/ext-staff-availability.adapter";
import { peopleAppManifest } from "../../people/people.manifest";
import { DependencyResolverService } from "../../platform/application/services/dependency-resolver.service";
import { TenantEntitlementService } from "../../platform/application/services/tenant-entitlement.service";
import type { AppRegistryPort } from "../../platform/application/ports/app-registry.port";
import { DisableAppUseCase } from "../../platform/application/use-cases/disable-app.usecase";
import { EnableAppUseCase } from "../../platform/application/use-cases/enable-app.usecase";
import { PrismaTenantAppInstallRepositoryAdapter } from "../../platform/infrastructure/adapters/prisma-tenant-app-install-repository.adapter";
import { FeatureCatalogService } from "../../platform-entitlements/application/feature-catalog.service";
import { TenantEntitlementsService } from "../../platform-entitlements/application/tenant-entitlements.service";
import { TenantEntitlementsReadAdapter } from "../../platform-entitlements/adapters/tenant-entitlements-read.adapter";
import { AuthorizeWorkspaceUseCase } from "../../workspaces/public";
import { PrismaWorkspaceRepository } from "../../workspaces/infrastructure/adapters/prisma-workspace-repository.adapter";
import { RosterPeriodsController } from "../adapters/http/roster-periods.controller";
import { RosterPublicationsController } from "../adapters/http/roster-publications.controller";
import { ShiftTemplatesController } from "../adapters/http/shift-templates.controller";
import { ShiftsStaffController } from "../adapters/http/shifts-staff.controller";
import { RosterCoverageController } from "../adapters/http/roster-coverage.controller";
import { CoverageSettingsUseCase } from "../application/coverage-settings.usecase";
import { RosterCoverageUseCase } from "../application/roster-coverage.usecase";
import { ShiftAssignmentsUseCase } from "../application/shift-assignments.usecase";
import { ShiftConflictService } from "../application/shift-conflict.service";
import { PlannedShiftsUseCase } from "../application/planned-shifts.usecase";
import { RosterPeriodsUseCase } from "../application/roster-periods.usecase";
import { RosterPublicationsUseCase } from "../application/roster-publications.usecase";
import { ShiftTemplatesUseCase } from "../application/shift-templates.usecase";
import { ShiftsAccessService } from "../application/shifts-access.service";
import { ShiftsCommandRunner } from "../application/shifts-command-runner";
import { ShiftsStaffService } from "../application/shifts-staff.service";
import { ExtShiftsRepositoryAdapter } from "../infrastructure/ext-shifts-repository.adapter";
import { shiftsAppManifest } from "../shifts.manifest";

/** Only an explicitly named disposable database is accepted. */
export function shiftsTestDatabase(): string | undefined {
  const url = process.env.SHIFTS_TEST_DATABASE_URL;
  return url && /^postgres(?:ql)?:\/\/[^/]+\/shifts_test_[a-z0-9_]+(?:\?.*)?$/.test(url)
    ? url
    : undefined;
}

/**
 * Entitlement changes run in SERIALIZABLE transactions. Test files that set up tenants in parallel
 * can hit false serialization conflicts, so idempotent setup steps retry them.
 */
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

const manage = ["shifts.roster.read", "shifts.roster.manage"];
const publish = ["shifts.roster.read", "shifts.roster.publish"];
const roleKeys = {
  manager: [...manage, "shifts.roster.publish", "people.directory.read"],
  planner: manage,
  publisher: publish,
  viewer: ["shifts.roster.read"],
  staff: ["shifts.self.read", "people.self.read"],
  outsider: [...manage, "shifts.roster.publish"],
} as const;
export type ShiftsActor = keyof typeof roleKeys;

export async function shiftsFixture(
  prisma: PrismaService,
  options: { clock?: ClockPort; outbox?: OutboxPort } = {}
) {
  const clock = options.clock ?? { now: () => new Date("2026-12-05T10:00:00.000Z") };
  const tenantA = randomUUID(),
    tenantB = randomUUID(),
    workspaceA = randomUUID(),
    workspaceA2 = randomUUID(),
    workspaceB = randomUUID();
  const users = Object.fromEntries(
    Object.keys(roleKeys).map((actor) => [actor, randomUUID()])
  ) as Record<ShiftsActor, string>;
  for (const [tenantId, workspaces, actors] of [
    [tenantA, [workspaceA, workspaceA2], ["manager", "planner", "publisher", "viewer", "staff"]],
    [tenantB, [workspaceB], ["outsider"]],
  ] as const) {
    await prisma.tenant.create({ data: { id: tenantId, name: "Shifts test", slug: tenantId } });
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
        data: roleKeys[actor].map((permissionKey: string) => ({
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
  const outbox = options.outbox ?? new PrismaOutboxAdapter(prisma);
  const manifests = [peopleAppManifest, shiftsAppManifest];
  const registry: AppRegistryPort = {
    get: (id) => manifests.find((manifest) => manifest.appId === id),
    list: () => manifests,
    findByCapability: (key) => manifests.filter((manifest) => manifest.capabilities?.includes(key)),
    has: (id) => manifests.some((manifest) => manifest.appId === id),
  };
  const catalog = new FeatureCatalogService(registry);
  catalog.compileCatalog();
  const appInstalls = new PrismaTenantAppInstallRepositoryAdapter(prisma);
  const resolver = new DependencyResolverService();
  const enableApp = new EnableAppUseCase(registry, appInstalls, resolver, audit, {
    newId: randomUUID,
  });
  const disableApp = new DisableAppUseCase(registry, appInstalls, resolver, audit);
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
  for (const [tenantId, actorUserId] of [
    [tenantA, users.manager],
    [tenantB, users.outsider],
  ]) {
    await retryWriteConflict(() => enableApp.execute({ tenantId, actorUserId, appId: "people" }));
    await retryWriteConflict(() => enableApp.execute({ tenantId, actorUserId, appId: "shifts" }));
    // Shifts ships `defaultEnabled: false`; the tenant opts in explicitly.
    await retryWriteConflict(() =>
      entitlementService.updateAppEnablement(tenantId, "shifts", true, actorUserId)
    );
  }

  const kv = new PrismaExtKvAdapter(prisma);
  const staffRepo = new ExtStaffRepositoryAdapter(prisma, kv);
  const staffLookup = new StaffOperationsLookup(staffRepo);
  const saveStaff = async (workspaceId: string, displayName: string, archived = false) => {
    const scope = { tenantId: tenantA, workspaceId };
    const now = "2026-11-01T09:00:00.000Z";
    const profile = StaffProfileSchema.parse({
      id: randomUUID(),
      workspaceId,
      displayName,
      version: 1,
      archivedAt: archived ? now : null,
      createdAt: now,
      updatedAt: now,
    });
    await staffRepo.transaction(scope, (tx) => staffRepo.save(scope, profile, tx));
    return profile;
  };
  const anna = await saveStaff(workspaceA, "Anna");
  const ben = await saveStaff(workspaceA, "Ben");
  const archivedStaff = await saveStaff(workspaceA, "Otto", true);
  const foreignStaff = await saveStaff(workspaceA2, "Other workspace");

  const repo = new ExtShiftsRepositoryAdapter(prisma, kv);
  const access = new ShiftsAccessService(permissions, entitlements);
  const runner = new ShiftsCommandRunner(repo, access);
  const staff = new ShiftsStaffService(staffLookup, access);
  const periods = new RosterPeriodsUseCase(repo, access, runner, audit, clock);
  // SHIFT-02: neutral People availability, conflict rules, coverage and assignments.
  const staffSchedules = new ExtStaffAvailabilityAdapter(kv);
  const staffAbsences = new ExtStaffAbsenceAdapter(prisma, kv);
  const availability = new StaffShiftAvailabilityLookup(staffSchedules, staffAbsences);
  const conflicts = new ShiftConflictService(repo, staffLookup, availability);
  const coverage = new RosterCoverageUseCase(repo, staffLookup, access, conflicts, clock);
  const coverageSettings = new CoverageSettingsUseCase(repo, staffLookup, runner, audit, clock);
  const assignments = new ShiftAssignmentsUseCase(
    repo,
    staffLookup,
    runner,
    conflicts,
    audit,
    clock
  );
  const shifts = new PlannedShiftsUseCase(repo, runner, staff, audit, clock, conflicts);
  const publications = new RosterPublicationsUseCase(
    repo,
    access,
    runner,
    staff,
    audit,
    outbox,
    clock
  );
  const templates = new ShiftTemplatesUseCase(repo, access, runner, audit, clock);

  const tokens = Object.fromEntries(
    (Object.keys(users) as ShiftsActor[]).map((actor) => [
      actor,
      { userId: users[actor], tenantId: actor === "outsider" ? tenantB : tenantA },
    ])
  ) as Record<ShiftsActor, { userId: string; tenantId: string }>;
  const auth = new AuthGuard(
    {
      verifyAccessToken: async (token) =>
        token in tokens
          ? {
              ...tokens[token as ShiftsActor],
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
  const module = await Test.createTestingModule({
    controllers: [
      RosterPeriodsController,
      RosterPublicationsController,
      ShiftTemplatesController,
      ShiftsStaffController,
      RosterCoverageController,
    ],
    providers: [
      { provide: RosterPeriodsUseCase, useValue: periods },
      { provide: PlannedShiftsUseCase, useValue: shifts },
      { provide: RosterPublicationsUseCase, useValue: publications },
      { provide: ShiftTemplatesUseCase, useValue: templates },
      { provide: ShiftsStaffService, useValue: staff },
      { provide: RosterCoverageUseCase, useValue: coverage },
      { provide: CoverageSettingsUseCase, useValue: coverageSettings },
      { provide: ShiftAssignmentsUseCase, useValue: assignments },
      { provide: AuthGuard, useValue: auth },
    ],
  })
    .overrideGuard(AuthGuard)
    .useValue(auth)
    .compile();
  const app = module.createNestApplication();
  app.useGlobalFilters(new ProblemDetailsExceptionFilter());
  await app.init();

  const ctx = (actor: ShiftsActor = "manager", workspaceId = workspaceA): UseCaseContext => ({
    tenantId: actor === "outsider" ? tenantB : tenantA,
    workspaceId: actor === "outsider" ? workspaceB : workspaceId,
    userId: users[actor],
    correlationId: "shifts-test",
  });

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
    periods,
    shifts,
    publications,
    templates,
    staff,
    enableApp,
    disableApp,
    entitlementService,
    tenantA,
    tenantB,
    workspaceA,
    workspaceA2,
    workspaceB,
    users,
    anna,
    ben,
    archivedStaff,
    foreignStaff,
    staffRepo,
    staffSchedules,
    staffAbsences,
    coverage,
    assignments,
    ctx,
    cleanup,
    // SHIFT-03: shared request guard, clock and outbox for additional controllers and use cases.
    auth,
    clock,
    outbox,
    audit,
    access,
    runner,
    kv,
    entitlements,
  };
}
export type ShiftsFixture = Awaited<ReturnType<typeof shiftsFixture>>;
