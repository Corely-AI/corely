import { createTestDb, stopSharedContainer, type PostgresTestDb } from "@corely/testkit";
import { PrismaService } from "@corely/data";
import { CustomerDtoSchema, ListCustomersOutputSchema } from "@corely/contracts";
import type { INestApplication } from "@nestjs/common";
import { Test, type TestingModule } from "@nestjs/testing";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ProblemDetailsExceptionFilter } from "../../../shared/exceptions/problem-details.filter";
import { ClassesModule } from "../../classes/classes.module";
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
import { PartyModule } from "../party.module";

vi.setConfig({ hookTimeout: 120_000, testTimeout: 120_000 });

describe("Students CLI session access (PostgreSQL)", () => {
  let db: PostgresTestDb;
  let module: TestingModule;
  let app: INestApplication;
  let api: ReturnType<typeof request>;

  beforeAll(async () => {
    db = await createTestDb();
    module = await Test.createTestingModule({ imports: [PartyModule, ClassesModule] })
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

  async function org(label: string) {
    const owner = await module
      .get(SignUpUseCase)
      .execute(buildSignUpInput({ email: `${label}@example.test`, idempotencyKey: label }));
    for (const appId of ["parties", "classes"]) {
      await module
        .get(TenantEntitlementsService)
        .updateAppEnablement(owner.tenantId, appId, true, owner.userId);
    }
    const { workspace } = await module
      .get(CreateWorkspaceUseCase)
      .execute({ tenantId: owner.tenantId, userId: owner.userId, name: label, kind: "COMPANY" });
    return { ...owner, workspaceId: workspace.id };
  }

  const roles = async (partyId: string) =>
    (await db.client.partyRole.findMany({ where: { partyId } })).map(({ role }) => role).sort();

  it("lets a signed-in tutor add, find, update and enrol a student from the CLI", async () => {
    const owner = await org("students-cli-owner");
    const foreign = await org("students-cli-foreign");
    const token = "S".repeat(43);
    const auth = {
      Authorization: `Bearer ${token}`,
      "X-Tenant-Id": owner.tenantId,
      "X-Workspace-Id": owner.workspaceId,
    };
    const web = {
      Authorization: `Bearer ${owner.accessToken}`,
      "X-Workspace-Id": owner.workspaceId,
    };
    const authenticate = vi
      .spyOn(module.get(SsoSessionService), "authenticateCli")
      .mockResolvedValue(owner.userId);
    const origin = vi.spyOn(module.get(SsoHttpSecurity), "origin");
    try {
      // Without the trusted ingress, the CLI token is never resolved.
      const direct = await api.get("/customers/students").set(auth);
      expect([401, 404]).toContain(direct.status);
      expect(authenticate).not.toHaveBeenCalled();

      origin.mockReturnValue("https://app.example.test");
      const create = () =>
        api
          .post("/customers/students")
          .set({ ...auth, "X-Idempotency-Key": "student-1" })
          // The route fixes the role, whatever the request names.
          .send({ displayName: "Mai Tran", email: "mai@example.test", role: "SUPPLIER" })
          .expect(201);
      const student = CustomerDtoSchema.parse((await create()).body);
      expect(student).toMatchObject({ displayName: "Mai Tran", email: "mai@example.test" });
      expect(await roles(student.id)).toEqual(["CUSTOMER", "STUDENT"]);
      // A retry with the same key returns the first student instead of a second one.
      expect(CustomerDtoSchema.parse((await create()).body).id).toBe(student.id);

      // A customer who is not a student, added in the web app.
      const customer = CustomerDtoSchema.parse(
        (await api.post("/customers").set(web).send({ displayName: "Payer Ltd" }).expect(201)).body
      );

      const list = async (query = "") =>
        ListCustomersOutputSchema.parse(
          (await api.get(`/customers/students${query}`).set(auth).expect(200)).body
        ).items.map(({ id }) => id);
      expect(await list()).toEqual([student.id]);
      expect(await list("?q=mai")).toEqual([student.id]);
      expect(await list("?q=nobody")).toEqual([]);
      // A web sign-in still works on the student routes.
      const viaWeb = await api.get("/customers/students").set(web).expect(200);
      expect(viaWeb.body.items.map(({ id }: { id: string }) => id)).toEqual([student.id]);
      // The list Backoffice uses shows the same student.
      const backoffice = await api.get("/customers?role=STUDENT").set(web).expect(200);
      expect(backoffice.body.items.map(({ id }: { id: string }) => id)).toEqual([student.id]);

      const path = `/customers/students/${student.id}`;
      expect(CustomerDtoSchema.parse((await api.get(path).set(auth).expect(200)).body).id).toBe(
        student.id
      );
      const updated = await api.patch(path).set(auth).send({ phone: "+49 30 000000" }).expect(200);
      expect(CustomerDtoSchema.parse(updated.body).phone).toBe("+49 30 000000");

      // A student is a person: an organization cannot be added, or made out of a student.
      const before = await db.client.party.count({ where: { tenantId: owner.tenantId } });
      for (const body of [
        { kind: "ORGANIZATION" },
        { organizationName: "Acme GmbH" },
        { industry: "Retail" },
        { vatId: "DE1" },
      ]) {
        for (const headers of [auth, web]) {
          const created = await api
            .post("/customers/students")
            .set(headers)
            .send({ displayName: "Acme GmbH", ...body });
          expect({ body, status: created.status }).toEqual({ body, status: 400 });
          const changed = await api.patch(path).set(headers).send(body);
          expect({ body, status: changed.status }).toEqual({ body, status: 400 });
        }
      }
      expect(await db.client.party.count({ where: { tenantId: owner.tenantId } })).toBe(before);
      await api.patch(path).set(auth).send({ kind: "INDIVIDUAL", vatId: null }).expect(200);

      // A record that is not a student cannot be read or changed through the student routes.
      await api.get(`/customers/students/${customer.id}`).set(auth).expect(404);
      await api
        .patch(`/customers/students/${customer.id}`)
        .set(auth)
        .send({ notes: "x" })
        .expect(404);
      // The other customer routes still take a web sign-in only.
      for (const route of ["/customers", `/customers/${customer.id}`, "/customers/search?q=mai"]) {
        const response = await api.get(route).set(auth);
        expect({ route, status: response.status }).toEqual({ route, status: 401 });
      }
      await api.post("/customers").set(auth).send({ displayName: "No" }).expect(401);

      // The student can be enrolled in a class group.
      const group = await api
        .post("/classes/class-groups")
        .set({ ...auth, "X-Idempotency-Key": "group-1" })
        .send({ name: "B1 evening", subject: "German", level: "B1", defaultPricePerSession: 0 })
        .expect(201);
      const enrollment = await api
        .post("/classes/enrollments")
        .set({ ...auth, "X-Idempotency-Key": "enrol-1" })
        .send({
          classGroupId: group.body.id ?? group.body.classGroup?.id,
          studentClientId: student.id,
          payerClientId: student.id,
        })
        .expect(201);
      expect(JSON.stringify(enrollment.body)).toContain(student.id);

      // The CLI principal is limited to workspaces the user belongs to.
      const foreignAuth = {
        ...auth,
        "X-Tenant-Id": foreign.tenantId,
        "X-Workspace-Id": foreign.workspaceId,
      };
      await api.get("/customers/students").set(foreignAuth).expect(403);
      // Another workspace's own tutor cannot reach this student.
      authenticate.mockResolvedValue(foreign.userId);
      await api.get(path).set(foreignAuth).expect(404);
      const foreignList = await api.get("/customers/students").set(foreignAuth).expect(200);
      expect(foreignList.body.items).toEqual([]);
      authenticate.mockResolvedValue(owner.userId);

      // The route's permission still decides: reading does not allow adding or changing.
      const membership = await db.client.membership.findUniqueOrThrow({
        where: { id: owner.membershipId },
      });
      await module
        .get<RolePermissionGrantRepositoryPort>(ROLE_PERMISSION_GRANT_REPOSITORY_TOKEN)
        .replaceAll(owner.tenantId, membership.roleId, [
          { key: "party.customers.read", effect: "ALLOW" },
        ]);
      await api.get(path).set(auth).expect(200);
      await api.patch(path).set(auth).send({ notes: "x" }).expect(403);
      await api
        .post("/customers/students")
        .set({ ...auth, "X-Idempotency-Key": "student-2" })
        .send({ displayName: "Second" })
        .expect(403);
    } finally {
      origin.mockRestore();
      authenticate.mockRestore();
    }
  });
});
