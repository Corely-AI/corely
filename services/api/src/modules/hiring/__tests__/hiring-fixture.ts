import { randomUUID } from "node:crypto";
import request from "supertest";
import { PrismaService, PrismaOutboxAdapter } from "@corely/data";
import { assetsFixture, type AssetsActor } from "../../assets/__tests__/assets-fixture";
import { ActiveWorkspaceQuery } from "../../workspaces/public";
import { CandidateDocumentsAdapter } from "../../documents/infrastructure/candidate-documents.adapter";
import { FakeObjectStoragePort } from "../../documents/testkit/fakes/fake-object-storage";
import { StaffDirectoryUseCase } from "../../people/public";
import { ExtStaffRepositoryAdapter } from "../../people/infrastructure/ext-staff-repository.adapter";
import { GetEffectivePermissionsUseCase } from "../../identity/public";
import { PrismaRolePermissionGrantRepository } from "../../identity/infrastructure/adapters/prisma-role-permission-grant-repository.adapter";
import { PrismaUserRepository } from "../../identity/infrastructure/adapters/prisma-user-repository.adapter";
import { HiringRetention } from "../application/hiring-retention";
import { HiringController } from "../adapters/http/hiring.controller";
import { HiringUseCase } from "../application/hiring.usecase";
import { ExtHiringStore } from "../infrastructure/ext-hiring-store";
import { hiringAppManifest } from "../hiring.manifest";

const url = process.env.HIRING_TEST_DATABASE_URL;
export const database =
  url && /^postgres(?:ql)?:\/\/[^/]+\/hiring_test_[a-z0-9_]+(?:\?.*)?$/.test(url) ? url : undefined;

export async function hiringFixture() {
  if (!database) {
    throw new Error("Disposable Hiring DB required");
  }
  process.env.DATABASE_URL = database;
  const prisma = new PrismaService();
  const objects = new FakeObjectStoragePort();
  const files = new CandidateDocumentsAdapter(objects, {
    STORAGE_KEY_PREFIX: "test",
    MAX_UPLOAD_BYTES: undefined,
  });
  // Reuse the two-tenant fixture, including its real workspace guard and entitlement catalog.
  let retention: HiringRetention | undefined;
  const base = await assetsFixture(prisma, {
    manifests: [hiringAppManifest],
    grants: {
      manager: ["hiring.manage", "people.directory.read", "people.profile.manage"],
      outsider: ["hiring.manage"],
    },
    extend: ({ kv, permissions, entitlements, audit, memberships, authorizeWorkspace }) => {
      const outbox = new PrismaOutboxAdapter(prisma);
      const lookup = { exists: async () => false };
      const staff = new StaffDirectoryUseCase(
        new ExtStaffRepositoryAdapter(prisma, kv),
        new GetEffectivePermissionsUseCase(
          new PrismaRolePermissionGrantRepository(prisma),
          memberships,
          authorizeWorkspace,
          new PrismaUserRepository(prisma)
        ),
        lookup,
        lookup,
        lookup,
        audit,
        outbox,
        entitlements,
        { lock: async () => {}, commitments: async () => [] }
      );
      retention = new HiringRetention(new ExtHiringStore(prisma, kv), files, audit, outbox);
      const service = new HiringUseCase(
        new ExtHiringStore(prisma, kv),
        permissions,
        entitlements,
        new ActiveWorkspaceQuery(prisma),
        files,
        staff,
        retention,
        audit,
        new PrismaOutboxAdapter(prisma)
      );
      return {
        controllers: [HiringController],
        providers: [{ provide: HiringUseCase, useValue: service }],
      };
    },
  });
  if (!retention) {
    throw new Error("Hiring fixture did not initialize retention");
  }
  const send = (
    body?: object,
    actor: AssetsActor = "manager",
    workspaceId = actor === "outsider" ? base.workspaceB : base.workspaceA,
    key: string = randomUUID(),
    path = ""
  ) => {
    const client = request(base.app.getHttpServer());
    const call = body
      ? client.post("/hiring/commands").set("Idempotency-Key", key).send(body)
      : client.get("/hiring" + path);
    return call.set("Authorization", "Bearer " + actor).set("X-Workspace-Id", workspaceId);
  };
  const opening = {
    type: "createOpening",
    title: "Designer",
    ownerId: base.users.manager,
    managerId: base.users.viewer,
  };
  const person = {
    type: "addCandidate",
    name: "Sample Applicant",
    email: "sample@example.invalid",
    phone: "+49 654321",
    source: "Direct",
    notes: "Private note",
  };
  return {
    ...base,
    send,
    opening,
    person,
    objects,
    retention,
    cleanup: async () => {
      await base.cleanup();
      await prisma.$disconnect();
    },
  };
}
export type HiringFixture = Awaited<ReturnType<typeof hiringFixture>>;
