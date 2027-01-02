import { PrismaOutboxAdapter, type PrismaService } from "@corely/data";
import type { ClockPort } from "@corely/kernel";
import type { TaskAttachmentsPort } from "../../documents/public";
import { GetEffectivePermissionsUseCase } from "../../identity/public";
import { PrismaRolePermissionGrantRepository } from "../../identity/infrastructure/adapters/prisma-role-permission-grant-repository.adapter";
import { PrismaUserRepository } from "../../identity/infrastructure/adapters/prisma-user-repository.adapter";
import { EmployeeTasksUseCase } from "../../tasks/application/employee-tasks.usecase";
import { TaskContextUseCase } from "../../tasks/application/task-context.usecase";
import type { TaskSourceReaders } from "../../tasks/application/ports/task-context.port";
import { ExtTaskContextAdapter } from "../../tasks/infrastructure/ext-task-context.adapter";
import { ExtTaskRepositoryAdapter } from "../../tasks/infrastructure/ext-task-repository.adapter";
import { tasksAppManifest } from "../../tasks/tasks.manifest";
import { TrainingAssignmentsController } from "../adapters/http/training-assignments.controller";
import { TrainingOverviewController } from "../adapters/http/training-overview.controller";
import { AssignmentViews } from "../application/assignment-views";
import { TrainingAssignmentsUseCase } from "../application/training-assignments.usecase";
import { TrainingFollowUps } from "../application/training-follow-ups";
import { TrainingOverviewUseCase } from "../application/training-overview.usecase";
import { TrainingSourceAccess } from "../application/training-source-access";
import { TrainingFollowUpTasksAdapter } from "../infrastructure/follow-up-tasks.adapter";
import { learningFixture, type FixtureParts } from "./learning-fixture";

const own = ["learning.own.read", "learning.own.attest"];
/** Members of tenant A beyond the base fixture's actors. */
const actors = {
  /** Assigned staff member who may open Knowledge and sees their own tasks. */
  lena: [...own, "knowledge.read", "tasks.read"],
  /** Assigned staff member who may read but not attest. */
  ben: ["learning.own.read"],
  /** Lena's manager: sees direct reports' records, nothing more. */
  mia: [...own, "learning.records.read"],
  /** Named reviewer. */
  rita: [...own, "learning.paths.read", "knowledge.read"],
  /** Named as reviewer but may not read training paths. */
  noPathReviewer: own,
  /** Holds records.manage without paths.read: every owner command must refuse. */
  recordsOnly: ["learning.records.manage"],
  /** Training owner who may not create tasks. */
  ownerWithoutTasks: [
    "learning.paths.read",
    "learning.paths.manage",
    "learning.records.manage",
    "knowledge.read",
  ],
} as const;
export type AssignmentActor = keyof typeof actors;

/** The Learning fixture with assignments mounted on the real People and Tasks use cases. */
export async function assignmentsFixture(prisma: PrismaService) {
  let instant = new Date("2027-01-04T10:00:00.000Z");
  const clock: ClockPort = { now: () => new Date(instant) };
  const built: {
    followUps?: TrainingFollowUps;
    overviews?: TrainingOverviewUseCase;
    taskContext?: TaskContextUseCase;
    tasks?: EmployeeTasksUseCase;
    taskRepo?: ExtTaskRepositoryAdapter;
  } = {};

  const extend = (parts: FixtureParts) => {
    const effective = new GetEffectivePermissionsUseCase(
      new PrismaRolePermissionGrantRepository(prisma),
      parts.memberships,
      parts.authorizeWorkspace,
      new PrismaUserRepository(prisma)
    );
    const outbox = new PrismaOutboxAdapter(prisma);
    const taskRepo = new ExtTaskRepositoryAdapter(prisma, parts.kv);
    const tasks = new EmployeeTasksUseCase(
      taskRepo,
      effective,
      parts.staff,
      parts.entitlements,
      parts.audit,
      outbox
    );
    const sources = {
      training: new TrainingSourceAccess(parts.repo, parts.access, parts.visibility),
    } as unknown as TaskSourceReaders;
    const taskContext = new TaskContextUseCase(
      tasks,
      parts.staff,
      taskRepo,
      new ExtTaskContextAdapter(parts.kv),
      sources,
      {} as TaskAttachmentsPort,
      parts.audit
    );
    const followUpTasks = new TrainingFollowUpTasksAdapter(tasks, taskContext);
    const followUps = new TrainingFollowUps(
      parts.repo,
      parts.access,
      parts.directory,
      followUpTasks,
      outbox,
      parts.audit,
      parts.clock
    );
    const views = new AssignmentViews(
      parts.directory,
      parts.visibility,
      parts.stepViews,
      followUpTasks
    );
    const overviews = new TrainingOverviewUseCase(
      parts.repo,
      parts.access,
      parts.runner,
      parts.visibility,
      views,
      parts.directory,
      parts.stepViews,
      followUps,
      parts.audit,
      parts.clock
    );
    const assignments = new TrainingAssignmentsUseCase(
      parts.repo,
      parts.access,
      parts.runner,
      parts.visibility,
      views,
      parts.directory,
      parts.stepViews,
      followUps,
      parts.audit,
      parts.clock
    );
    Object.assign(built, { followUps, overviews, taskContext, tasks, taskRepo });
    return {
      controllers: [TrainingAssignmentsController, TrainingOverviewController],
      providers: [
        { provide: TrainingAssignmentsUseCase, useValue: assignments },
        { provide: TrainingOverviewUseCase, useValue: overviews },
      ],
    };
  };

  const base = await learningFixture(prisma, {
    clock,
    manifests: [tasksAppManifest],
    actors,
    grants: {
      owner: ["learning.records.manage", "learning.own.read", "tasks.read", "tasks.manage"],
      colleague: ["learning.records.manage", "learning.own.read", "tasks.read", "tasks.manage"],
      outsider: ["learning.records.manage", "tasks.read", "tasks.manage"],
    },
    extend,
  });
  const { followUps, overviews, taskContext, tasks, taskRepo } = built;
  if (!followUps || !overviews || !taskContext || !tasks || !taskRepo) {
    throw new Error("Assignments fixture was not built");
  }
  return {
    ...base,
    followUps,
    overviews,
    taskContext,
    tasks,
    taskRepo,
    setNow(value: string) {
      instant = new Date(value);
    },
  };
}
export type AssignmentsFixture = Awaited<ReturnType<typeof assignmentsFixture>>;
