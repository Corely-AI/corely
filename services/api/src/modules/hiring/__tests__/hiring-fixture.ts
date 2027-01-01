import { randomUUID } from "node:crypto";
import request from "supertest";
import { PrismaService, PrismaOutboxAdapter } from "@corely/data";
import { assetsFixture, type AssetsActor } from "../../assets/__tests__/assets-fixture";
import { ActiveWorkspaceQuery } from "../../workspaces/public";
import { CandidateDocumentsAdapter } from "../../documents/infrastructure/candidate-documents.adapter";
import { FakeObjectStoragePort } from "../../documents/testkit/fakes/fake-object-storage";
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
  const base = await assetsFixture(prisma, {
    manifests: [hiringAppManifest],
    grants: { manager: ["hiring.manage"], outsider: ["hiring.manage"] },
    extend: ({ kv, permissions, entitlements, audit }) => {
      const service = new HiringUseCase(
        new ExtHiringStore(prisma, kv),
        permissions,
        entitlements,
        new ActiveWorkspaceQuery(prisma),
        files,
        audit,
        new PrismaOutboxAdapter(prisma)
      );
      return {
        controllers: [HiringController],
        providers: [{ provide: HiringUseCase, useValue: service }],
      };
    },
  });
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
    cleanup: async () => {
      await base.cleanup();
      await prisma.$disconnect();
    },
  };
}
export type HiringFixture = Awaited<ReturnType<typeof hiringFixture>>;
