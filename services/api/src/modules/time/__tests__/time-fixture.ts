import { randomUUID } from "node:crypto";
import { Test } from "@nestjs/testing";
import request from "supertest";
import type { EnvService } from "@corely/config";
import { TimeEventPayloadSchemas, type ClockifyUser } from "@corely/contracts";
import { PrismaExtKvAdapter, type PrismaService } from "@corely/data";
import type { ClockPort } from "@corely/kernel";
import { staffFixture } from "../../people/__tests__/staff-fixture";
import { peopleAppManifest } from "../../people/people.manifest";
import { AuthGuard } from "../../identity/adapters/http/auth.guard";
import { AuthorizeRequestContextUseCase } from "../../identity/application/use-cases/authorize-request-context.usecase";
import { GetWorkspacePermissionsUseCase } from "../../identity/public";
import { PrismaMembershipRepository } from "../../identity/infrastructure/adapters/prisma-membership-repository.adapter";
import { PrismaRolePermissionGrantRepository } from "../../identity/infrastructure/adapters/prisma-role-permission-grant-repository.adapter";
import { PrismaUserRepository } from "../../identity/infrastructure/adapters/prisma-user-repository.adapter";
import { AuthorizeWorkspaceUseCase } from "../../workspaces/public";
import { PrismaWorkspaceRepository } from "../../workspaces/infrastructure/adapters/prisma-workspace-repository.adapter";
import { PrismaIntegrationConnectionRepositoryAdapter } from "../../integrations/infrastructure/prisma/prisma-integration-connection-repository.adapter";
import { WorkspaceIntegrationConnections } from "../../integrations/public";
import { IntegrationSecretsService } from "../../integrations/infrastructure/secrets/integration-secrets.service";
import { EnableAppUseCase } from "../../platform/application/use-cases/enable-app.usecase";
import { DependencyResolverService } from "../../platform/application/services/dependency-resolver.service";
import { TenantEntitlementService } from "../../platform/application/services/tenant-entitlement.service";
import type { AppRegistryPort } from "../../platform/application/ports/app-registry.port";
import { FeatureCatalogService } from "../../platform-entitlements/application/feature-catalog.service";
import { TenantEntitlementsService } from "../../platform-entitlements/application/tenant-entitlements.service";
import { TenantEntitlementsReadAdapter } from "../../platform-entitlements/adapters/tenant-entitlements-read.adapter";
import { PrismaTenantFeatureOverrides } from "../../platform-entitlements/infrastructure/prisma-tenant-feature-overrides.adapter";
import { ProblemDetailsExceptionFilter } from "../../../shared/exceptions/problem-details.filter";
import { timeAppManifest } from "../time.manifest";
import { TimeAccessService } from "../application/time-access.service";
import { TimeRecordsUseCase } from "../application/time-records.usecase";
import { TimeCorrectionsUseCase } from "../application/time-corrections.usecase";
import { TimeSourcesUseCase } from "../application/time-sources.usecase";
import { TimeSyncUseCase } from "../application/time-sync.usecase";
import { TimePeriodStateService } from "../application/time-period-state.service";
import { TimePeriodsUseCase } from "../application/time-periods.usecase";
import { TimeExportsUseCase } from "../application/time-exports.usecase";
import { ExtTimePeriodRepositoryAdapter } from "../infrastructure/ext-time-period-repository.adapter";
import { TimePeriodsController } from "../adapters/http/time-periods.controller";
import {
  ClockifyRequestError,
  type ClockifyClientPort,
  type ClockifyCredentials,
  type ClockifyFailureKind,
} from "../application/ports/clockify-client.port";
import { ExtTimeRepositoryAdapter } from "../infrastructure/ext-time-repository.adapter";
import { IntegrationsTimeConnectionAdapter } from "../infrastructure/integrations-time-connection.adapter";
import { TimeController } from "../adapters/http/time.controller";
import { TimeSourcesController } from "../adapters/http/time-sources.controller";
import type { SourceEntry } from "../domain/source-import";

const url = process.env.TIME_TEST_DATABASE_URL;
const database = url && URL.canParse(url) ? new URL(url) : null;
const databaseName =
  database &&
  ["postgres:", "postgresql:"].includes(database.protocol) &&
  database.hostname &&
  /^\/time_test_[a-z0-9_]+$/.test(database.pathname)
    ? database.pathname.slice(1)
    : null;
export const timeTestsEnabled = databaseName !== null;
export const timeTestDatabaseUrl = databaseName ? url : undefined;

/** In-memory Clockify double serving synthetic entries; never calls the network. */
export class FakeClockify implements ClockifyClientPort {
  users: ClockifyUser[] = [];
  entries = new Map<string, SourceEntry[]>();
  failures = new Map<string, ClockifyFailureKind>();
  unsupportedIds = new Map<string, string[]>();
  incomplete = new Set<string>();
  entryCalls = 0;
  beforeEntries?: () => Promise<void>;
  lastEntryCredentials: ClockifyCredentials | null = null;
  lastUserCredentials: ClockifyCredentials | null = null;
  async listUsers(credentials: ClockifyCredentials) {
    this.lastUserCredentials = credentials;
    const failure = this.failures.get("*");
    if (failure) {
      throw new ClockifyRequestError(failure, null);
    }
    return this.users;
  }
  async listEntries(credentials: ClockifyCredentials, userId: string) {
    this.entryCalls += 1;
    this.lastEntryCredentials = credentials;
    await this.beforeEntries?.();
    const failure = this.failures.get(userId) ?? this.failures.get("*");
    if (failure) {
      throw new ClockifyRequestError(failure, failure === "auth" ? 401 : 429);
    }
    const unsupportedIds = [...(this.unsupportedIds.get(userId) ?? [])];
    return {
      entries: [...(this.entries.get(userId) ?? [])],
      unsupported: unsupportedIds.length,
      unsupportedIds,
      complete: !this.incomplete.has(userId),
      pages: 1,
      largestPage: this.entries.get(userId)?.length ?? 0,
    };
  }
}

export const TIME_KEYS = [
  "time.self.read",
  "time.self.correct",
  "time.records.read",
  "time.corrections.review",
  "time.sources.manage",
  "time.periods.review",
  "time.export",
];

const isWriteConflict = (error: unknown) =>
  /TransactionWriteConflict|write conflict|deadlock/i.test(String(error));

/**
 * Serializable platform setup (app enablement) can conflict when suites share the disposable
 * database in parallel. Setup is retried with fresh synthetic tenants; assertions never are.
 */
export async function timeFixture(prisma: PrismaService) {
  const [target] = await prisma.$queryRaw<
    { database: string }[]
  >`SELECT current_database() AS database`;
  if (!databaseName || target?.database !== databaseName) {
    throw new Error("Time tests require the configured disposable database");
  }
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await createTimeFixture(prisma);
    } catch (error) {
      if (attempt >= 5 || !isWriteConflict(error)) {
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, 100 * attempt));
    }
  }
}

async function createTimeFixture(prisma: PrismaService) {
  const f = await staffFixture(prisma);
  let now = new Date("2026-11-20T12:00:00.000Z");
  const clock: ClockPort = { now: () => new Date(now) };
  const memberships = new PrismaMembershipRepository(prisma);
  const authorizeWorkspace = new AuthorizeWorkspaceUseCase(new PrismaWorkspaceRepository(prisma));
  const permissions = new GetWorkspacePermissionsUseCase(
    new PrismaRolePermissionGrantRepository(prisma),
    memberships,
    authorizeWorkspace
  );
  const manifests = [peopleAppManifest, timeAppManifest];
  const registry: AppRegistryPort = {
    get: (id) => manifests.find((manifest) => manifest.appId === id),
    list: () => manifests,
    findByCapability: (key) => manifests.filter((m) => m.capabilities?.includes(key)),
    has: (id) => manifests.some((manifest) => manifest.appId === id),
  };
  const catalog = new FeatureCatalogService(registry);
  catalog.compileCatalog();
  const enableApp = new EnableAppUseCase(
    registry,
    f.appInstalls,
    new DependencyResolverService(),
    f.audit,
    {
      newId: () => randomUUID(),
    }
  );
  const entitlementService = new TenantEntitlementsService(
    new PrismaTenantFeatureOverrides(prisma),
    catalog,
    enableApp,
    f.audit
  );
  const entitlements = new TenantEntitlementService(
    f.appInstalls,
    registry,
    new TenantEntitlementsReadAdapter(entitlementService)
  );
  for (const [tenantId, actorUserId] of [
    [f.tenantA, f.manager],
    [f.tenantB, f.outsider],
  ]) {
    // Time defaults to disabled; enabling writes the install and the app.time.enabled feature.
    await entitlementService.updateAppEnablement(tenantId, "time", true, actorUserId);
  }
  const grant = (roleId: string, keys: string[], effect: "ALLOW" | "DENY" = "ALLOW") =>
    prisma.rolePermissionGrant.createMany({
      data: keys.map((permissionKey) => ({
        tenantId: roleId === f.staffRole || roleId === f.managerRole ? f.tenantA : f.tenantB,
        roleId,
        permissionKey,
        effect,
      })),
      skipDuplicates: true,
    });
  await grant(f.managerRole, TIME_KEYS);
  await grant(f.staffRole, ["time.self.read", "time.self.correct"]);
  const outsiderRole = (await prisma.membership.findFirstOrThrow({ where: { userId: f.outsider } }))
    .roleId;
  await grant(outsiderRole, TIME_KEYS);

  const repo = new ExtTimeRepositoryAdapter(prisma, new PrismaExtKvAdapter(prisma));
  const env = { INTEGRATIONS_SECRET_KEY: "synthetic-integration-key" } as unknown as EnvService;
  const connections = new IntegrationsTimeConnectionAdapter(
    new WorkspaceIntegrationConnections(
      new PrismaIntegrationConnectionRepositoryAdapter(prisma),
      new IntegrationSecretsService(env)
    )
  );
  let timeZone = "Europe/Berlin";
  const access = new TimeAccessService(permissions, entitlements, f.staffLookup, {
    timeZone: async () => timeZone,
  });
  const clockify = new FakeClockify();
  const periodRepo = new ExtTimePeriodRepositoryAdapter(prisma, new PrismaExtKvAdapter(prisma));
  const periodState = new TimePeriodStateService(
    access,
    repo,
    periodRepo,
    f.audit,
    f.outbox,
    clock
  );
  const periods = new TimePeriodsUseCase(
    access,
    periodState,
    repo,
    periodRepo,
    f.audit,
    f.outbox,
    clock
  );
  const records = new TimeRecordsUseCase(access, repo, connections, clock, periods);
  const exportsUseCase = new TimeExportsUseCase(
    access,
    repo,
    periodRepo,
    f.audit,
    f.outbox,
    clock,
    periodState
  );
  const corrections = new TimeCorrectionsUseCase(
    access,
    repo,
    f.audit,
    f.outbox,
    clock,
    connections,
    periodState
  );
  const sources = new TimeSourcesUseCase(access, repo, connections, clockify, f.audit, clock);
  const syncs = new TimeSyncUseCase(
    access,
    repo,
    connections,
    clockify,
    f.audit,
    f.outbox,
    clock,
    periodState
  );

  const tokens = {
    manager: { userId: f.manager, tenantId: f.tenantA },
    staff: { userId: f.staff, tenantId: f.tenantA },
    outsider: { userId: f.outsider, tenantId: f.tenantB },
  };
  const auth = new AuthGuard(
    {
      verifyAccessToken: async (token) =>
        token in tokens
          ? {
              ...tokens[token as keyof typeof tokens],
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
    controllers: [TimeController, TimeSourcesController, TimePeriodsController],
    providers: [
      { provide: TimeRecordsUseCase, useValue: records },
      { provide: TimeCorrectionsUseCase, useValue: corrections },
      { provide: TimeSourcesUseCase, useValue: sources },
      { provide: TimeSyncUseCase, useValue: syncs },
      { provide: TimePeriodsUseCase, useValue: periods },
      { provide: TimeExportsUseCase, useValue: exportsUseCase },
      { provide: AuthGuard, useValue: auth },
    ],
  })
    .overrideGuard(AuthGuard)
    .useValue(auth)
    .compile();
  const app = module.createNestApplication();
  app.useGlobalFilters(new ProblemDetailsExceptionFilter());
  await app.init();

  const createStaff = async (displayName: string, accountId?: string) =>
    f.usecase.command(
      "create",
      null,
      { displayName, ...(accountId ? { accountId } : {}) },
      randomUUID(),
      f.ctx
    );
  const http = (
    method: "get" | "post" | "put",
    path: string,
    token = "manager",
    body?: object,
    options: { key?: string; workspace?: string } = {}
  ) => {
    const agent = request(app.getHttpServer());
    const call = agent[method](path)
      .set("Authorization", `Bearer ${token}`)
      .set("X-Workspace-Id", options.workspace ?? f.workspaceA)
      .set("X-Idempotency-Key", options.key ?? randomUUID());
    return body ? call.send(body) : call;
  };
  const kvRecords = () =>
    prisma.extKv.count({
      where: { tenantId: f.tenantA, moduleId: "time", scope: `workspace:${f.workspaceA}:records` },
    });
  /** Time events the outbox would reject: unknown type or a payload outside its contract. */
  const undeliverableEvents = async () => {
    const schemas = new Map(Object.entries(TimeEventPayloadSchemas));
    const events = await prisma.outboxEvent.findMany({
      where: {
        tenantId: { in: [f.tenantA, f.tenantB] },
        eventType: { startsWith: "time." },
      },
    });
    return events
      .filter(
        (event) => !schemas.get(event.eventType)?.safeParse(JSON.parse(event.payloadJson)).success
      )
      .map((event) => ({ eventType: event.eventType, payload: event.payloadJson }));
  };
  async function cleanup() {
    const undeliverable = await undeliverableEvents();
    await app.close();
    await prisma.extKv.deleteMany({
      where: { tenantId: { in: [f.tenantA, f.tenantB] }, moduleId: "time" },
    });
    await prisma.integrationConnection.deleteMany({
      where: { tenantId: { in: [f.tenantA, f.tenantB] } },
    });
    await f.cleanup();
    // Checked for every scenario, so a sender cannot drift from the event contract unnoticed.
    if (undeliverable.length > 0) {
      throw new Error(`Undeliverable Time events: ${JSON.stringify(undeliverable)}`);
    }
  }
  return {
    ...f,
    app,
    repo,
    clockify,
    records,
    corrections,
    sources,
    syncs,
    periods,
    periodRepo,
    entitlements,
    enableApp,
    grant,
    createStaff,
    http,
    kvRecords,
    setNow: (value: string) => {
      now = new Date(value);
    },
    setTimeZone: (value: string) => {
      timeZone = value;
    },
    cleanup,
  };
}

export const entry = (
  entryId: string,
  userId: string,
  startAt: string,
  endAt: string | null,
  type: SourceEntry["type"] = "REGULAR"
): SourceEntry => ({ entryId, userId, startAt, endAt, type, description: null });
