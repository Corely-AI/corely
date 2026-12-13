import { PrismaExtKvAdapter, PrismaOutboxAdapter, type PrismaService } from "@corely/data";
import type { ClockPort } from "@corely/kernel";
import { GetEffectivePermissionsUseCase } from "../../identity/public";
import { PrismaRolePermissionGrantRepository } from "../../identity/infrastructure/adapters/prisma-role-permission-grant-repository.adapter";
import { PrismaUserRepository } from "../../identity/infrastructure/adapters/prisma-user-repository.adapter";
import { VendorBillLinkAccess } from "../../purchasing/application/vendor-bill-link-access";
import { purchasingAppManifest } from "../../purchasing/purchasing.manifest";
import type { TaskAttachmentsPort } from "../../documents/public";
import { EmployeeTasksUseCase } from "../../tasks/application/employee-tasks.usecase";
import { TaskContextUseCase } from "../../tasks/application/task-context.usecase";
import type { TaskSourceReaders } from "../../tasks/application/ports/task-context.port";
import { ExtTaskContextAdapter } from "../../tasks/infrastructure/ext-task-context.adapter";
import { ExtTaskRepositoryAdapter } from "../../tasks/infrastructure/ext-task-repository.adapter";
import { tasksAppManifest } from "../../tasks/tasks.manifest";
import { EquipmentFollowUpController } from "../adapters/http/follow-up.controller";
import { EquipmentSourceAccess } from "../application/equipment-source-access";
import { EquipmentFollowUpUseCase } from "../application/follow-up.usecase";
import { PurchaseReferenceUseCase } from "../application/purchase-reference.usecase";
import { ExtFollowUpRepositoryAdapter } from "../infrastructure/ext-follow-up-repository.adapter";
import { FollowUpTasksAdapter } from "../infrastructure/follow-up-tasks.adapter";
import { assetsFixture, type AssetsFixtureParts } from "./assets-fixture";

export interface TestBill {
  id: string;
  workspaceId: string | null;
  billNumber: string | null;
  billDate: string | null;
}

/** The Assets fixture with the real Tasks use cases and the real Purchasing access check. */
export async function followUpFixture(prisma: PrismaService) {
  let instant = new Date("2026-12-12T10:00:00.000Z");
  const clock: ClockPort = { now: () => new Date(instant) };
  const bills = new Map<string, TestBill>();
  const built: { followUps?: EquipmentFollowUpUseCase; taskContext?: TaskContextUseCase } = {};

  const extend = (parts: AssetsFixtureParts) => {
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
      equipment: new EquipmentSourceAccess(parts.repo, parts.access),
    } as unknown as TaskSourceReaders;
    const taskContext = new TaskContextUseCase(
      tasks,
      parts.staff,
      taskRepo,
      new ExtTaskContextAdapter(new PrismaExtKvAdapter(prisma)),
      sources,
      {} as TaskAttachmentsPort,
      parts.audit
    );
    const repository = new ExtFollowUpRepositoryAdapter(prisma, parts.kv);
    const followUps = new EquipmentFollowUpUseCase(
      parts.repo,
      repository,
      parts.access,
      parts.runner,
      parts.staff,
      new FollowUpTasksAdapter(tasks, taskContext),
      outbox,
      parts.audit,
      clock
    );
    const links = new VendorBillLinkAccess(
      { findById: async (_tenantId, id) => (bills.get(id) ?? null) as never },
      parts.permissions,
      parts.entitlements
    );
    const purchases = new PurchaseReferenceUseCase(
      parts.repo,
      repository,
      parts.access,
      parts.runner,
      links,
      parts.audit
    );
    Object.assign(built, { followUps, taskContext });
    return {
      controllers: [EquipmentFollowUpController],
      providers: [
        { provide: EquipmentFollowUpUseCase, useValue: followUps },
        { provide: PurchaseReferenceUseCase, useValue: purchases },
      ],
    };
  };

  const base = await assetsFixture(prisma, {
    clock,
    manifests: [tasksAppManifest, purchasingAppManifest],
    grants: {
      manager: ["tasks.read", "tasks.manage", "purchasing.read"],
      outsider: ["tasks.read", "tasks.manage", "purchasing.read"],
      auditor: ["tasks.read"],
    },
    extend,
  });
  const { followUps, taskContext } = built;
  if (!followUps || !taskContext) {
    throw new Error("Follow-up fixture was not built");
  }
  return {
    ...base,
    followUps,
    taskContext,
    bills,
    setNow(value: string) {
      instant = new Date(value);
    },
  };
}
export type FollowUpFixture = Awaited<ReturnType<typeof followUpFixture>>;
