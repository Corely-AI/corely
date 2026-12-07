import { randomUUID } from "node:crypto";
import { Test } from "@nestjs/testing";
import { WorkflowDefinitionRepository, type PrismaService } from "@corely/data";
import type { OperationalRequestKind, ShiftRequestDraft } from "@corely/contracts";
import type { UseCaseContext } from "@corely/kernel";
import { ProblemDetailsExceptionFilter } from "../../../shared/exceptions/problem-details.filter";
import { ApprovalPolicyService } from "../../approvals/public";
import { PrismaApprovalPolicyRepository } from "../../approvals/infrastructure/repositories/prisma-approval-policy-repository";
import type { DocumentsApplication, OperationalRequestDocuments } from "../../documents/public";
import type { GetWorkspacePermissionsUseCase } from "../../identity/public";
import { AuthGuard } from "../../identity/adapters/http/auth.guard";
import {
  StaffOperationsLookup,
  StaffShiftAvailabilityLookup,
  type StaffAbsenceUseCase,
} from "../../people/public";
import type { TenantEntitlementService } from "../../platform/public";
import { OperationalRequestsController } from "../../requests/adapters/http/operational-requests.controller";
import { OperationalRequestsUseCase } from "../../requests/application/operational-requests.usecase";
import { ExtOperationalRequestRepository } from "../../requests/infrastructure/ext-operational-request-repository";
import { MyShiftRequestsController } from "../adapters/http/my-shift-requests.controller";
import { MyShiftRequestsUseCase } from "../application/my-shift-requests.usecase";
import { ShiftChangeRequestsService } from "../application/shift-change-requests.service";
import { ShiftConflictService } from "../application/shift-conflict.service";
import { publicationFixture } from "./publication-fixture";
import type { ShiftsActor } from "./shifts-fixture";

/**
 * SHIFT-04 fixture: the SHIFT-03 publication fixture plus the real Requests use case wired to
 * the real Shifts applier. Requests permissions and entitlements are stubbed (Requests is not
 * under test here); Shifts authorization, storage, locks and publication are real.
 * Lena (account `staff`) and Ben (account `viewer`) may request; `manager` reviews.
 */
export async function shiftRequestsFixture(prisma: PrismaService) {
  const base = await publicationFixture(prisma);
  // Ben's account may use staff self-service too.
  const viewerRole = await prisma.membership.findFirstOrThrow({
    where: { tenantId: base.tenantA, userId: base.users.viewer },
  });
  await prisma.rolePermissionGrant.create({
    data: {
      tenantId: base.tenantA,
      roleId: viewerRole.roleId,
      permissionKey: "shifts.self.read",
      effect: "ALLOW",
    },
  });
  const requesters = new Set([base.users.staff, base.users.viewer]);
  const requestPermissions = {
    execute: async (context: UseCaseContext) => ({
      permissions: {
        allowAll: false,
        denied: [],
        allowed: [
          "requests.read",
          ...(context.userId && requesters.has(context.userId) ? ["requests.own.submit"] : []),
          ...(context.userId === base.users.manager
            ? ["requests.review", "requests.routing.manage"]
            : []),
        ],
      },
    }),
  } as unknown as GetWorkspacePermissionsUseCase;
  const requestEntitlements = {
    getTenantEntitlement: async () => ({ isAppEnabled: () => true }),
    isAppEnabled: async () => true,
  } as unknown as TenantEntitlementService;
  const lookup = new StaffOperationsLookup(base.staffRepo);
  const conflicts = new ShiftConflictService(
    base.repo,
    lookup,
    new StaffShiftAvailabilityLookup(base.staffSchedules, base.staffAbsences)
  );
  const shiftChanges = new ShiftChangeRequestsService(
    base.repo,
    lookup,
    base.access,
    base.entitlements,
    conflicts,
    base.publications,
    base.audit,
    base.clock
  );
  const requests = new OperationalRequestsUseCase(
    new ExtOperationalRequestRepository(prisma, base.kv),
    requestPermissions,
    requestEntitlements,
    lookup,
    new ApprovalPolicyService(
      new PrismaApprovalPolicyRepository(new WorkflowDefinitionRepository(prisma))
    ),
    {} as OperationalRequestDocuments,
    {} as DocumentsApplication,
    base.audit,
    base.outbox,
    {} as StaffAbsenceUseCase,
    { canRead: async () => false },
    shiftChanges
  );
  const myRequests = new MyShiftRequestsUseCase(
    base.repo,
    lookup,
    lookup,
    base.access,
    conflicts,
    base.clock
  );
  const module = await Test.createTestingModule({
    controllers: [MyShiftRequestsController, OperationalRequestsController],
    providers: [
      { provide: MyShiftRequestsUseCase, useValue: myRequests },
      { provide: OperationalRequestsUseCase, useValue: requests },
      { provide: AuthGuard, useValue: base.auth },
    ],
  })
    .overrideGuard(AuthGuard)
    .useValue(base.auth)
    .compile();
  const app = module.createNestApplication();
  app.useGlobalFilters(new ProblemDetailsExceptionFilter());
  await app.init();

  for (const kind of ["SHIFT_CLAIM", "SHIFT_SWAP"] satisfies OperationalRequestKind[]) {
    await requests.configureRoute(
      kind,
      { reviewerUserId: base.users.manager },
      base.key(),
      base.ctx("manager")
    );
  }

  /** Creates and submits a claim or swap as `actor`. */
  async function propose(draft: ShiftRequestDraft, actor: ShiftsActor = "staff") {
    const created = await requests.command("create", "", draft, base.key(), base.ctx(actor));
    return requests.command(
      "submit",
      created.id,
      { version: created.version },
      base.key(),
      base.ctx(actor)
    );
  }
  const decide = (
    id: string,
    version: number,
    decision: "APPROVE" | "REJECT" | "RETURN",
    note: string | null = null,
    key = base.key()
  ) => requests.decide(id, { version, decision, note }, key, base.ctx("manager"));

  async function cleanup() {
    await app.close();
    await prisma.workflowDefinition.deleteMany({ where: { tenantId: base.tenantA } });
    await base.cleanup();
  }

  return {
    ...base,
    requestsApp: app,
    requests,
    myRequests,
    shiftChanges,
    lookup,
    conflicts,
    propose,
    decide,
    cleanup,
  };
}
export type ShiftRequestsFixture = Awaited<ReturnType<typeof shiftRequestsFixture>>;

export const claimDraft = (
  periodId: string,
  shiftId: string,
  publicationVersion = 1
): ShiftRequestDraft => ({
  kind: "SHIFT_CLAIM",
  periodId,
  shiftId,
  publicationVersion,
  policyDocumentId: null,
});

export const swapDraft = (
  periodId: string,
  shiftId: string,
  counterpartStaffId: string,
  counterpartShiftId: string | null = null,
  publicationVersion = 1
): ShiftRequestDraft => ({
  kind: "SHIFT_SWAP",
  periodId,
  shiftId,
  publicationVersion,
  counterpartStaffId,
  counterpartShiftId,
  policyDocumentId: null,
});

export const newKey = () => `shift04-${randomUUID()}`;
