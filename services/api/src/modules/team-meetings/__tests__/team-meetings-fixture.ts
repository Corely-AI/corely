import { randomUUID } from "node:crypto";
import { Test } from "@nestjs/testing";
import { json } from "express";
import {
  NOTIFICATION_EVENTS,
  StaffProfileSchema,
  type AgendaLink,
  type NotificationIntentPayload,
} from "@corely/contracts";
import { PromptRegistry, StaticPromptProvider, promptDefinitions } from "@corely/prompts";
import type { EnvService } from "@corely/config";
import request from "supertest";
import {
  PrismaAuditAdapter,
  PrismaExtKvAdapter,
  PrismaOutboxAdapter,
  type PrismaService,
} from "@corely/data";
import type { AuditPort, ClockPort, UseCaseContext } from "@corely/kernel";
import type { AiTextPort, AiTextRequest } from "../../../shared/ai/ai-text.port";
import { aiCopilotAppManifest } from "../../ai-copilot/ai-copilot.manifest";
import type { TaskAttachmentsPort } from "../../documents/public";
import { PrismaNotificationRepository } from "../../notifications/infrastructure/prisma-notification.repository";
import { PublishNotificationUseCase } from "../../notifications/public";
import { PrismaTenantFeatureOverrides } from "@/modules/platform-entitlements/infrastructure/prisma-tenant-feature-overrides.adapter";
import { ProblemDetailsExceptionFilter } from "../../../shared/exceptions/problem-details.filter";
import { AuthGuard } from "../../identity/adapters/http/auth.guard";
import { AuthorizeRequestContextUseCase } from "../../identity/application/use-cases/authorize-request-context.usecase";
import {
  GetEffectivePermissionsUseCase,
  GetWorkspacePermissionsUseCase,
} from "../../identity/public";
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
import { EmployeeTasksUseCase } from "../../tasks/application/employee-tasks.usecase";
import type { TaskSourceReaders } from "../../tasks/application/ports/task-context.port";
import { TaskContextUseCase } from "../../tasks/application/task-context.usecase";
import { ExtTaskContextAdapter } from "../../tasks/infrastructure/ext-task-context.adapter";
import { ExtTaskRepositoryAdapter } from "../../tasks/infrastructure/ext-task-repository.adapter";
import { tasksAppManifest } from "../../tasks/tasks.manifest";
import { AuthorizeWorkspaceUseCase } from "../../workspaces/public";
import { PrismaWorkspaceRepository } from "../../workspaces/infrastructure/adapters/prisma-workspace-repository.adapter";
import { MeetingActionsController } from "../adapters/http/meeting-actions.controller";
import { MeetingAssistController } from "../adapters/http/meeting-assist.controller";
import { TeamMeetingsController } from "../adapters/http/team-meetings.controller";
import { MeetingActionsUseCase } from "../application/meeting-actions.usecase";
import { MeetingAssistUseCase } from "../application/meeting-assist.usecase";
import { MeetingHistoryUseCase } from "../application/meeting-history.usecase";
import { MeetingMinutesUseCase } from "../application/meeting-minutes.usecase";
import { MeetingSourceAccess } from "../application/meeting-source-access";
import type { AgendaLinksPort } from "../application/ports/agenda-links.port";
import { TeamMeetingsAccessService } from "../application/team-meetings-access.service";
import { TeamMeetingsCommandRunner } from "../application/team-meetings-command-runner";
import { TeamMeetingsUseCase } from "../application/team-meetings.usecase";
import { MeetingTasksAdapter } from "../infrastructure/meeting-tasks.adapter";
import { ExtTeamMeetingsRepositoryAdapter } from "../infrastructure/ext-team-meetings-repository.adapter";
import { teamMeetingsAppManifest } from "../team-meetings.manifest";

/** Only an explicitly named disposable database is accepted. */
export function teamMeetingsTestDatabase(): string | undefined {
  const url = process.env.TEAM_MEETINGS_TEST_DATABASE_URL;
  return url && /^postgres(?:ql)?:\/\/[^/]+\/team_meetings_test_[a-z0-9_]+(?:\?.*)?$/.test(url)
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

const participate = ["meetings.participate"];
const taskManager = ["tasks.read", "tasks.manage"];
const roleKeys = {
  /** Sees and changes every meeting; has no staff profile. */
  manager: [...participate, "meetings.manage", ...taskManager],
  /** May create tasks in Tasks. */
  organizer: [...participate, ...taskManager],
  /** Sees and completes only their own tasks. */
  attendee: [...participate, "tasks.read", "tasks.own.update"],
  /** Sees their own tasks in Tasks but may change none. */
  taskReader: [...participate, "tasks.read"],
  /** Holds the meeting permission but attends nothing and has no access to Tasks. */
  colleague: participate,
  /** Holds the permission but has no staff profile. */
  noProfile: participate,
  /** Holds manage without participate: every endpoint must still refuse. */
  manageOnly: ["meetings.manage"],
  bystander: ["people.directory.read"],
  outsider: [...participate, "meetings.manage", ...taskManager],
} as const;
export type MeetingsActor = keyof typeof roleKeys;
const withProfile: MeetingsActor[] = ["organizer", "attendee", "colleague", "taskReader"];

export interface MeetingsSendOptions {
  actor?: MeetingsActor;
  workspaceId?: string;
  body?: object;
  key?: string;
}

export async function teamMeetingsFixture(
  prisma: PrismaService,
  options: { clock?: ClockPort } = {}
) {
  const clock = options.clock ?? { now: () => new Date("2027-01-04T09:00:00.000Z") };
  const tenantA = randomUUID(),
    tenantB = randomUUID(),
    workspaceA = randomUUID(),
    workspaceA2 = randomUUID(),
    workspaceB = randomUUID();
  const users = Object.fromEntries(
    Object.keys(roleKeys).map((actor) => [actor, randomUUID()])
  ) as Record<MeetingsActor, string>;
  for (const [tenantId, workspaces, actors] of [
    [
      tenantA,
      [workspaceA, workspaceA2],
      [
        "manager",
        "organizer",
        "attendee",
        "colleague",
        "noProfile",
        "manageOnly",
        "bystander",
        "taskReader",
      ],
    ],
    [tenantB, [workspaceB], ["outsider"]],
  ] as const) {
    await prisma.tenant.create({ data: { id: tenantId, name: "Meetings test", slug: tenantId } });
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
  const authorizeWorkspace = new AuthorizeWorkspaceUseCase(new PrismaWorkspaceRepository(prisma));
  const permissions = new GetWorkspacePermissionsUseCase(
    new PrismaRolePermissionGrantRepository(prisma),
    memberships,
    authorizeWorkspace
  );
  const audit = new PrismaAuditAdapter(prisma);
  const manifests = [
    peopleAppManifest,
    tasksAppManifest,
    teamMeetingsAppManifest,
    aiCopilotAppManifest,
  ];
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
        tenantId === tenantB ? users.outsider : users.manager
      )
    );
  for (const [tenantId, actorUserId] of [
    [tenantA, users.manager],
    [tenantB, users.outsider],
  ]) {
    for (const appId of ["people", "tasks", "team-meetings", "ai-copilot"]) {
      await retryWriteConflict(() => enableApp.execute({ tenantId, actorUserId, appId }));
    }
    await setAppEnabled("tasks", tenantId, true);
    await setAppEnabled("ai-copilot", tenantId, true);
    // Meeting notes ship `defaultEnabled: false`; the tenant opts in explicitly.
    await setAppEnabled("team-meetings", tenantId, true);
  }

  const kv = new PrismaExtKvAdapter(prisma);
  const repo = new ExtTeamMeetingsRepositoryAdapter(prisma, kv);
  const staffRepo = new ExtStaffRepositoryAdapter(prisma, kv);
  const staff = new StaffOperationsLookup(staffRepo);
  const access = new TeamMeetingsAccessService(permissions, entitlements, staff);
  const runner = new TeamMeetingsCommandRunner(repo, access);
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
  /** Targets each user may open, as Knowledge and Documents would answer. */
  const readableLinks = new Map<string, Set<string>>();
  const linkKey = (link: AgendaLink) => `${link.kind}:${link.id}`;
  const isReadable = async (link: AgendaLink, userId = "") => {
    // Like Knowledge and Documents, this read takes a connection of its own.
    await prisma.$queryRaw`SELECT 1`;
    return readableLinks.get(userId)?.has(linkKey(link)) ?? false;
  };
  let linksDown = false;
  const links: AgendaLinksPort = {
    canRead: async (link, ctx) => {
      if (linksDown) {
        throw new Error("Synthetic Knowledge outage");
      }
      return isReadable(link, ctx.userId);
    },
    titleOf: async (link, ctx) =>
      (await isReadable(link, ctx.userId)) ? `Title of ${link.id}` : null,
  };
  const meetings = new TeamMeetingsUseCase(repo, access, runner, staff, links, auditPort, clock);

  // The real Tasks use cases: follow-up is created, linked and read through them.
  const taskRepo = new ExtTaskRepositoryAdapter(prisma, kv);
  const tasks = new EmployeeTasksUseCase(
    taskRepo,
    new GetEffectivePermissionsUseCase(
      new PrismaRolePermissionGrantRepository(prisma),
      memberships,
      authorizeWorkspace,
      new PrismaUserRepository(prisma)
    ),
    staff,
    entitlements,
    auditPort,
    new PrismaOutboxAdapter(prisma)
  );
  const taskContext = new TaskContextUseCase(
    tasks,
    staff,
    taskRepo,
    new ExtTaskContextAdapter(kv),
    { meeting: new MeetingSourceAccess(repo, access) } as unknown as TaskSourceReaders,
    {} as TaskAttachmentsPort,
    auditPort
  );
  const meetingTasks = new MeetingTasksAdapter(tasks, taskContext);
  const actions = new MeetingActionsUseCase(
    repo,
    access,
    runner,
    staff,
    meetingTasks,
    auditPort,
    clock
  );

  /** Stands in for the model: replies are queued by a test, requests are kept for inspection. */
  const modelReplies: Array<string | Error> = [];
  const modelRequests: AiTextRequest[] = [];
  const model: AiTextPort = {
    async generateText(request) {
      modelRequests.push(request);
      const reply = modelReplies.shift();
      if (reply === undefined) {
        throw new Error("No model reply was queued for this test");
      }
      if (reply instanceof Error) {
        throw reply;
      }
      return reply;
    },
  };
  const assist = new MeetingAssistUseCase(
    repo,
    access,
    meetingTasks,
    new PromptRegistry([new StaticPromptProvider(promptDefinitions)]),
    { APP_ENV: "test" } as EnvService,
    kv,
    model,
    auditPort,
    clock
  );
  const outbox = new PrismaOutboxAdapter(prisma);
  const minutes = new MeetingMinutesUseCase(repo, access, runner, staff, outbox, auditPort, clock);
  const publisher = new PublishNotificationUseCase(new PrismaNotificationRepository(prisma));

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
  const staffIds = {} as Record<"organizer" | "attendee" | "colleague" | "taskReader", string>;
  for (const actor of withProfile) {
    staffIds[actor as keyof typeof staffIds] = await addStaff(`Staff ${actor}`, {
      accountId: users[actor],
    });
  }

  const tokens = Object.fromEntries(
    (Object.keys(users) as MeetingsActor[]).map((actor) => [
      actor,
      { userId: users[actor], tenantId: actor === "outsider" ? tenantB : tenantA },
    ])
  ) as Record<MeetingsActor, { userId: string; tenantId: string }>;
  const auth = new AuthGuard(
    {
      verifyAccessToken: async (token) =>
        token in tokens
          ? {
              ...tokens[token as MeetingsActor],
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
    controllers: [TeamMeetingsController, MeetingActionsController, MeetingAssistController],
    providers: [
      { provide: TeamMeetingsUseCase, useValue: meetings },
      { provide: MeetingActionsUseCase, useValue: actions },
      { provide: MeetingAssistUseCase, useValue: assist },
      { provide: MeetingMinutesUseCase, useValue: minutes },
      { provide: MeetingHistoryUseCase, useValue: new MeetingHistoryUseCase(repo, access, staff) },
      { provide: AuthGuard, useValue: auth },
    ],
  })
    .overrideGuard(AuthGuard)
    .useValue(auth)
    .compile();
  const app = module.createNestApplication({ bodyParser: false });
  app.use(json({ limit: "1mb" }));
  app.useGlobalFilters(new ProblemDetailsExceptionFilter());
  await app.init();

  /** Paths below `/team-meetings`. */
  const send = (
    method: "get" | "post" | "put" | "patch" | "delete",
    path: string,
    options: MeetingsSendOptions = {}
  ) => {
    const actor = options.actor ?? "organizer";
    const agent = request(app.getHttpServer());
    let call = agent[method](`/team-meetings${path}`)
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
      await prisma.notificationRecipient.deleteMany({ where: { tenantId } });
      await prisma.notification.deleteMany({ where: { tenantId } });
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
    setAppEnabled,
    addStaff,
    archiveStaff,
    staffIds,
    /** Lets one actor open a linked procedure or document. */
    allowLink(actor: MeetingsActor, link: AgendaLink) {
      const set = readableLinks.get(users[actor]) ?? new Set<string>();
      set.add(linkKey(link));
      readableLinks.set(users[actor], set);
    },
    tasks,
    taskContext,
    /** Queues what the model answers next; an Error makes the call fail. */
    modelReplies,
    /** Every request sent to the model so far. */
    modelRequests,
    /** The notification requests written to the outbox for tenant A, oldest first. */
    async notificationIntents(): Promise<NotificationIntentPayload[]> {
      const events = await prisma.outboxEvent.findMany({
        where: { tenantId: tenantA, eventType: NOTIFICATION_EVENTS.INTENT },
        orderBy: { createdAt: "asc" },
      });
      return events.map((event) => JSON.parse(event.payloadJson) as NotificationIntentPayload);
    },
    /** Delivers one request the way the background handler does. */
    deliver: (payload: NotificationIntentPayload) => publisher.execute(payload),
    /** The trusted context a request of this actor would carry. */
    ctxOf(actor: MeetingsActor, workspaceId = workspaceA): UseCaseContext {
      return {
        tenantId: actor === "outsider" ? tenantB : tenantA,
        workspaceId,
        userId: users[actor],
      };
    },
    tenantA,
    tenantB,
    workspaceA,
    workspaceA2,
    workspaceB,
    users,
    /** Makes checking a new link fail, as when Knowledge or Documents cannot answer. */
    setLinksDown(down: boolean) {
      linksDown = down;
    },
    /** Makes the next audit write fail inside the command transaction. */
    failNextAuditWrite() {
      failNextAudit = true;
    },
    cleanup,
  };
}
export type TeamMeetingsFixture = Awaited<ReturnType<typeof teamMeetingsFixture>>;
