import { createTestDb, stopSharedContainer, type PostgresTestDb } from "@corely/testkit";
import { PrismaService } from "@corely/data";
import { ProgramDetailSchema } from "@corely/contracts";
import type { INestApplication } from "@nestjs/common";
import { Test, type TestingModule } from "@nestjs/testing";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ProblemDetailsExceptionFilter } from "../../../shared/exceptions/problem-details.filter";
import { SsoHttpSecurity } from "../../identity/adapters/http/sso-http-security";
import {
  ROLE_PERMISSION_GRANT_REPOSITORY_TOKEN,
  type RolePermissionGrantRepositoryPort,
} from "../../identity/application/ports/role-permission-grant-repository.port";
import { SsoSessionService } from "../../identity/application/services/sso-session.service";
import { SignUpUseCase } from "../../identity/application/use-cases/sign-up.usecase";
import { buildSignUpInput } from "../../identity/testkit/builders/build-signup-input";
import { TenantEntitlementsService } from "../../platform-entitlements";
import { CreateWorkspaceUseCase } from "../../workspaces/application/use-cases/create-workspace.usecase";
import { ClassesModule } from "../classes.module";

vi.setConfig({ hookTimeout: 120_000, testTimeout: 120_000 });

/** One read route per teaching resource the CLI can list without an identifier. */
const readRoutes = [
  "/classes/programs",
  "/classes/class-groups",
  "/classes/sessions",
  "/classes/enrollments",
];

/** Billing and applications: a CLI session is refused even behind the trusted ingress. */
const webOnlyRoutes = [
  ["get", "/classes/settings"],
  ["patch", "/classes/settings"],
  ["get", "/classes/billing/preview?month=2027-01"],
  ["post", "/classes/billing/runs"],
  ["post", "/classes/billing/runs/run-1/lock"],
  ["get", "/classes/billing/runs/run-1/send-progress/stream"],
  ["get", "/classes/enrollments/enrollment-1/billing-plan"],
  ["put", "/classes/enrollments/enrollment-1/billing-plan"],
  ["post", "/classes/enrollments/enrollment-1/billing-plan/generate-invoices"],
  ["post", "/classes/class-groups/group-1/applications"],
  ["post", "/classes/enrollments/enrollment-1/approve"],
  ["get", "/classes/teacher/dashboard/summary"],
] as const;

describe("Classes CLI session access (PostgreSQL)", () => {
  let db: PostgresTestDb;
  let module: TestingModule;
  let app: INestApplication;
  let api: ReturnType<typeof request>;

  beforeAll(async () => {
    db = await createTestDb();
    module = await Test.createTestingModule({ imports: [ClassesModule] })
      .overrideProvider(PrismaService)
      .useValue(db.client)
      .compile();
    app = module.createNestApplication();
    app.useGlobalFilters(new ProblemDetailsExceptionFilter());
    await app.init();
    api = request(app.getHttpServer());
  });
  afterAll(async () => {
    await app?.close();
    await db?.down();
    await stopSharedContainer();
  });

  const setClassesApp = (owner: { tenantId: string; userId: string }, enabled: boolean) =>
    module
      .get(TenantEntitlementsService)
      .updateAppEnablement(owner.tenantId, "classes", enabled, owner.userId);

  async function org(label: string) {
    const owner = await module
      .get(SignUpUseCase)
      .execute(buildSignUpInput({ email: `${label}@example.test`, idempotencyKey: label }));
    await setClassesApp(owner, true);
    const { workspace } = await module
      .get(CreateWorkspaceUseCase)
      .execute({ tenantId: owner.tenantId, userId: owner.userId, name: label, kind: "COMPANY" });
    return { ...owner, workspaceId: workspace.id };
  }

  it("lets a signed-in tutor set up a program through the trusted ingress only", async () => {
    const owner = await org("classes-cli-owner");
    const foreign = await org("classes-cli-foreign");
    const token = "C".repeat(43);
    const auth = {
      Authorization: `Bearer ${token}`,
      "X-Tenant-Id": owner.tenantId,
      "X-Workspace-Id": owner.workspaceId,
    };
    const authenticate = vi
      .spyOn(module.get(SsoSessionService), "authenticateCli")
      .mockResolvedValue(owner.userId);
    const origin = vi.spyOn(module.get(SsoHttpSecurity), "origin");
    try {
      // Without the trusted ingress, the CLI token is never resolved.
      const direct = await api.get("/classes/programs").set(auth);
      expect([401, 404]).toContain(direct.status);
      expect(authenticate).not.toHaveBeenCalled();

      origin.mockReturnValue("https://app.example.test");
      for (const route of readRoutes) {
        const response = await api.get(route).set(auth);
        expect({ route, status: response.status }).toEqual({ route, status: 200 });
      }
      expect(authenticate).toHaveBeenCalledWith(token);
      expect(origin).toHaveBeenCalledWith(expect.anything(), true);

      const web = {
        Authorization: `Bearer ${owner.accessToken}`,
        "X-Workspace-Id": owner.workspaceId,
      };
      for (const [method, route] of webOnlyRoutes) {
        const response = await api[method](route).set(auth);
        expect({ method, route, status: response.status }).toEqual({ method, route, status: 401 });
      }
      await api.get("/classes/settings").set(web).expect(200);

      // With the app turned off, neither sign-in reaches a classes route.
      await setClassesApp(owner, false);
      for (const headers of [auth, web]) {
        for (const route of readRoutes) {
          const response = await api.get(route).set(headers);
          expect({ route, status: response.status }).toEqual({ route, status: 403 });
        }
      }
      for (const [method, route] of webOnlyRoutes) {
        const response = await api[method](route).set(web);
        expect({ method, route, status: response.status }).toEqual({ method, route, status: 403 });
      }
      await setClassesApp(owner, true);

      const outline = {
        title: "Exam preparation B1",
        levelTag: "B1",
        sessionTemplates: [
          { index: 1, title: "Reading: notices and adverts", type: "LECTURE" },
          { index: 2, title: "Writing: a semi-formal email", type: "LAB" },
        ],
        milestoneTemplates: [{ index: 1, title: "Mock exam: reading", type: "ASSESSMENT" }],
      };
      const create = () =>
        api
          .post("/classes/programs")
          .set({ ...auth, "X-Idempotency-Key": "outline-1" })
          .send(outline)
          .expect(201);
      const created = ProgramDetailSchema.parse((await create()).body);
      expect(created.sessionTemplates.map(({ title }) => title)).toEqual(
        outline.sessionTemplates.map(({ title }) => title)
      );
      expect(created.milestoneTemplates).toHaveLength(1);
      // A retry with the same key returns the first program instead of a second one.
      expect(ProgramDetailSchema.parse((await create()).body).program.id).toBe(created.program.id);
      const listed = await api.get("/classes/programs?levelTag=B1").set(auth).expect(200);
      expect(listed.body.items.map(({ id }: { id: string }) => id)).toEqual([created.program.id]);

      // The same key in another workspace of the tenant is a new request there.
      const { workspace: second } = await module.get(CreateWorkspaceUseCase).execute({
        tenantId: owner.tenantId,
        userId: owner.userId,
        name: "classes-cli-second",
        kind: "COMPANY",
      });
      const secondAuth = { ...auth, "X-Workspace-Id": second.id };
      const createInSecond = () =>
        api
          .post("/classes/programs")
          .set({ ...secondAuth, "X-Idempotency-Key": "outline-1" })
          .send({ ...outline, title: "Second workspace outline" })
          .expect(201);
      const other = ProgramDetailSchema.parse((await createInSecond()).body);
      expect(other.program.id).not.toBe(created.program.id);
      expect(other.program.title).toBe("Second workspace outline");
      // It still deduplicates within that workspace.
      expect(ProgramDetailSchema.parse((await createInSecond()).body).program.id).toBe(
        other.program.id
      );
      const inSecond = await api.get("/classes/programs").set(secondAuth).expect(200);
      expect(inSecond.body.items.map(({ id }: { id: string }) => id)).toEqual([other.program.id]);
      expect(ProgramDetailSchema.parse((await create()).body).program.id).toBe(created.program.id);

      const path = `/classes/programs/${created.program.id}`;
      expect(ProgramDetailSchema.parse((await api.get(path).set(auth).expect(200)).body)).toEqual(
        created
      );

      // The CLI principal is limited to workspaces the user belongs to.
      const foreignAuth = {
        ...auth,
        "X-Tenant-Id": foreign.tenantId,
        "X-Workspace-Id": foreign.workspaceId,
      };
      await api.get("/classes/programs").set(foreignAuth).expect(403);
      await api
        .get("/classes/programs")
        .set({ ...auth, "X-Workspace-Id": "" })
        .expect(400);
      // Another workspace's own tutor cannot read this program.
      authenticate.mockResolvedValue(foreign.userId);
      await api.get(path).set(foreignAuth).expect(404);
      authenticate.mockResolvedValue(owner.userId);

      // The route's permission still decides: viewing does not allow changing.
      const membership = await db.client.membership.findUniqueOrThrow({
        where: { id: owner.membershipId },
      });
      await module
        .get<RolePermissionGrantRepositoryPort>(ROLE_PERMISSION_GRANT_REPOSITORY_TOKEN)
        .replaceAll(owner.tenantId, membership.roleId, [
          { key: "classes.programs.view", effect: "ALLOW" },
        ]);
      await api.get(path).set(auth).expect(200);
      await api.patch(path).set(auth).send({ title: "Renamed" }).expect(403);
      await api
        .post("/classes/programs")
        .set({ ...auth, "X-Idempotency-Key": "outline-2" })
        .send(outline)
        .expect(403);
      await api.get("/classes/class-groups").set(auth).expect(403);
    } finally {
      origin.mockRestore();
      authenticate.mockRestore();
    }
  });
});
