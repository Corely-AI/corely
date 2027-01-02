import { PrismaExtKvAdapter, PrismaOutboxAdapter, type PrismaService } from "@corely/data";
import type { OpenBukTimezone } from "../../booking/public";
import type { TaskAttachmentsPort } from "../../documents/public";
import { PrismaRolePermissionGrantRepository } from "../../identity/infrastructure/adapters/prisma-role-permission-grant-repository.adapter";
import { PrismaUserRepository } from "../../identity/infrastructure/adapters/prisma-user-repository.adapter";
import { GetEffectivePermissionsUseCase } from "../../identity/public";
import { EmployeeTasksController } from "../../tasks/adapters/http/employee-tasks.controller";
import { TaskContextController } from "../../tasks/adapters/http/task-context.controller";
import { EmployeeTasksUseCase } from "../../tasks/application/employee-tasks.usecase";
import { TaskContextUseCase } from "../../tasks/application/task-context.usecase";
import { ExtTaskContextAdapter } from "../../tasks/infrastructure/ext-task-context.adapter";
import { ExtTaskRepositoryAdapter } from "../../tasks/infrastructure/ext-task-repository.adapter";
import { tasksAppManifest } from "../../tasks/tasks.manifest";
import { InitiativeTasksController } from "../adapters/http/initiative-tasks.controller";
import { MilestonesController } from "../adapters/http/milestones.controller";
import { InitiativeTasksUseCase } from "../application/initiative-tasks.usecase";
import { MilestoneSourceAccess } from "../application/milestone-source-access";
import type { InitiativesUseCase } from "../application/initiatives.usecase";
import { MilestonesUseCase } from "../application/milestones.usecase";
import { MilestoneTasksAdapter } from "../infrastructure/milestone-tasks.adapter";
import { initiativesFixture, type InitiativesFixtureParts } from "./initiatives-fixture";

/** The Initiatives fixture with the real Tasks use cases, storage and HTTP endpoints. */
export async function milestoneTasksFixture(prisma: PrismaService, { timezone = "UTC" } = {}) {
  const workspaceTimezone = { forWorkspace: async () => timezone } as unknown as OpenBukTimezone;
  let useCases: { initiatives: InitiativesUseCase; initiativeTasks: InitiativeTasksUseCase };
  const extend = (parts: InitiativesFixtureParts) => {
    const taskRepo = new ExtTaskRepositoryAdapter(prisma, parts.kv);
    const tasks = new EmployeeTasksUseCase(
      taskRepo,
      new GetEffectivePermissionsUseCase(
        new PrismaRolePermissionGrantRepository(prisma),
        parts.memberships,
        parts.authorizeWorkspace,
        new PrismaUserRepository(prisma)
      ),
      parts.staff,
      parts.entitlements,
      parts.audit,
      new PrismaOutboxAdapter(prisma),
      workspaceTimezone
    );
    const taskContext = new TaskContextUseCase(
      tasks,
      parts.staff,
      taskRepo,
      new ExtTaskContextAdapter(new PrismaExtKvAdapter(prisma)),
      { milestone: new MilestoneSourceAccess(parts.repo, parts.access) },
      {} as TaskAttachmentsPort,
      parts.audit
    );
    const initiativeTasks = new InitiativeTasksUseCase(
      parts.initiatives,
      parts.access,
      parts.runner,
      parts.repo,
      new MilestoneTasksAdapter(tasks, taskContext, workspaceTimezone),
      parts.audit,
      parts.clock
    );
    useCases = { initiatives: parts.initiatives, initiativeTasks };
    return {
      controllers: [
        MilestonesController,
        InitiativeTasksController,
        EmployeeTasksController,
        TaskContextController,
      ],
      providers: [
        {
          provide: MilestonesUseCase,
          useValue: new MilestonesUseCase(parts.initiatives, parts.repo),
        },
        { provide: InitiativeTasksUseCase, useValue: initiativeTasks },
        { provide: EmployeeTasksUseCase, useValue: tasks },
        { provide: TaskContextUseCase, useValue: taskContext },
      ],
    };
  };
  const fixture = await initiativesFixture(prisma, {
    manifests: [tasksAppManifest],
    grants: {
      manager: ["tasks.read", "tasks.manage", "tasks.own.update"],
      member: ["tasks.read", "tasks.own.update"],
      stranger: ["tasks.read", "tasks.own.update"],
      // Manages initiatives but sees only their own tasks.
      coordinator: ["tasks.read", "tasks.own.update"],
      outsider: ["tasks.read", "tasks.manage"],
    },
    extend,
  });
  return { ...fixture, ...useCases };
}
export type MilestoneTasksFixture = Awaited<ReturnType<typeof milestoneTasksFixture>>;
