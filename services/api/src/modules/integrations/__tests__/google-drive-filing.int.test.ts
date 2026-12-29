import { randomUUID } from "node:crypto";
import type { INestApplication } from "@nestjs/common";
import { Test, type TestingModule } from "@nestjs/testing";
import { EnvService, validateEnv } from "@corely/config";
import { DEFAULT_DRIVE_FILING_TEMPLATE } from "@corely/contracts";
import { PrismaService } from "@corely/data";
import { GcsObjectStorageAdapter } from "@corely/storage";
import { createTestDb, stopSharedContainer, type PostgresTestDb } from "@corely/testkit";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ProblemDetailsExceptionFilter } from "../../../shared/exceptions/problem-details.filter";
import { HEADER_WORKSPACE_ID } from "../../../shared/request-context";
import { FakeObjectStoragePort } from "../../documents/testkit/fakes/fake-object-storage";
import {
  TOKEN_SERVICE_TOKEN,
  type TokenServicePort,
} from "../../identity/application/ports/token-service.port";
import { SignUpUseCase } from "../../identity/application/use-cases/sign-up.usecase";
import { buildSignUpInput } from "../../identity/testkit/builders/build-signup-input";
import { TenantEntitlementService } from "../../platform/public";
import { CreateWorkspaceUseCase } from "../../workspaces/application/use-cases/create-workspace.usecase";
import { DRIVE_FILING_SOURCES } from "../application/google-drive-filing.service";
import { GoogleDriveFilingModule } from "../google-drive-filing.module";
import { GoogleDriveClient } from "../infrastructure/providers/google-drive-client";
import type { DriveSourceReader } from "../public/drive-filing-source";

vi.setConfig({ hookTimeout: 240_000, testTimeout: 60_000 });
const apiPath = "/integrations/google-drive";
const usedCodes = new Set<string>();
const permissions = ["settings.integrations.read", "purchasing.read", "purchasing.write"];
const sourceId = "synthetic-bill";
const file = Buffer.from("%PDF-1.7\nSynthetic original\n");
const folderPrefix = "synthetic_";

describe("Drive filing HTTP boundary (PostgreSQL and fake Google)", () => {
  let db: PostgresTestDb;
  let prisma: PrismaService;
  let module: TestingModule;
  let app: INestApplication;
  let tenantId: string;
  let ownerId: string;
  let primary: string;
  let second: string;
  const ownerEmail = `drive-${randomUUID()}@example.invalid`;
  const requests = () => request(app.getHttpServer());

  function headers(userId: string, workspaceId: string, email = ownerEmail) {
    const access = module
      .get<TokenServicePort>(TOKEN_SERVICE_TOKEN, { strict: false })
      .generateAccessToken({ userId, email, tenantId, roleIds: [] });
    return { authorization: `Bearer ${access}`, [HEADER_WORKSPACE_ID]: workspaceId };
  }

  async function connect(actor: Record<string, string>, code: string) {
    const start = await requests().post(`${apiPath}/consent`).set(actor).expect(201);
    expect(start.headers["cache-control"]).toBe("no-store");
    const consent = new URL(start.body.consentUrl);
    expect(consent.searchParams.get("scope")).toContain("/auth/drive.file");
    expect(consent.searchParams.get("code_challenge_method")).toBe("S256");
    const callback = await requests()
      .get(`${apiPath}/callback`)
      .query({ state: consent.searchParams.get("state"), code })
      .expect(303);
    const destination = new URL(callback.headers.location);
    return {
      ticket: new URLSearchParams(destination.hash.slice(1)).get("driveTicket"),
      browserProof: start.body.browserProof,
    };
  }

  beforeAll(async () => {
    const localDatabase = process.env.GOOGLE_DRIVE_TEST_DATABASE_URL;
    if (localDatabase) {
      const url = new URL(localDatabase);
      if (!["127.0.0.1", "localhost"].includes(url.hostname) || !url.port) {
        throw new Error("Use a disposable local PostgreSQL database for the Drive filing test.");
      }
      vi.stubEnv("DATABASE_URL", localDatabase);
      prisma = new PrismaService();
    } else {
      db = await createTestDb();
      prisma = db.client;
    }
    vi.stubEnv("GOOGLE_DRIVE_OAUTH_CLIENT_ID", "test-drive-client");
    vi.stubEnv("GOOGLE_DRIVE_OAUTH_CLIENT_SECRET", "test-drive-secret");
    vi.stubEnv(
      "GOOGLE_DRIVE_OAUTH_REDIRECT_URI",
      "https://api.example.invalid/integrations/google-drive/callback"
    );
    vi.stubEnv("WEB_BASE_URL", "https://app.example.invalid");
    vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
      if (input === "https://oauth2.googleapis.com/token") {
        const body = new URLSearchParams(String(init?.body));
        if (body.get("grant_type") === "authorization_code") {
          const code = body.get("code");
          if (!code || usedCodes.has(code)) {
            return Response.json({ error: "invalid_grant" }, { status: 400 });
          }
          usedCodes.add(code);
        }
        return Response.json({
          access_token: "synthetic-access-token",
          refresh_token: "synthetic-refresh-token",
          scope: "https://www.googleapis.com/auth/drive.file",
        });
      }
      if (input === "https://openidconnect.googleapis.com/v1/userinfo") {
        return Response.json({
          sub: "example-google-subject",
          email: "finance@example.invalid",
          email_verified: true,
        });
      }
      throw new Error("Unexpected outbound request in the fake provider test");
    });
    const billSource: DriveSourceReader = {
      kind: "vendor-bill",
      async approved(scope, id) {
        return scope.workspaceId === primary && id === sourceId
          ? {
              revision: "approved-revision",
              date: "2026-12-19",
              reference: "INV-01",
              files: [
                {
                  key: "original",
                  kind: "original",
                  extension: "pdf",
                  read: async () => ({ bytes: file, contentType: "application/pdf" }),
                },
              ],
            }
          : null;
      },
    };
    module = await Test.createTestingModule({ imports: [GoogleDriveFilingModule] })
      .overrideProvider(EnvService)
      .useValue(new EnvService(validateEnv(process.env)))
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .overrideProvider(GcsObjectStorageAdapter)
      .useValue(new FakeObjectStoragePort())
      .overrideProvider(TenantEntitlementService)
      .useValue({ getTenantEntitlement: async () => ({ isAppEnabled: () => true }) })
      .overrideProvider(DRIVE_FILING_SOURCES)
      .useValue([billSource])
      .overrideProvider(GoogleDriveClient)
      .useValue({
        folder: async (_token: string, id: string) => ({
          id,
          name: id,
          sharedDrive: id.endsWith("shared"),
        }),
      })
      .compile();
    app = module.createNestApplication();
    app.useGlobalFilters(new ProblemDetailsExceptionFilter());
    await app.init();

    const owner = await module
      .get(SignUpUseCase)
      .execute(buildSignUpInput({ email: ownerEmail, idempotencyKey: ownerEmail }));
    ({ tenantId, userId: ownerId } = owner);
    const create = module.get(CreateWorkspaceUseCase, { strict: false });
    const createWorkspace = async (name: string) =>
      (await create.execute({ tenantId, userId: ownerId, kind: "COMPANY", name })).workspace.id;
    primary = await createWorkspace("Synthetic Shared");
    second = await createWorkspace("Synthetic Outside");
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    await app?.close();
    await db?.down();
    await stopSharedContainer();
  });

  it("isolates consent and filing by workspace and admits one queued job on repeated requests", async () => {
    const primaryHeaders = headers(ownerId, primary);
    const secondHeaders = headers(ownerId, second);
    await requests().get(`${apiPath}/settings`).expect(401);
    const consent = await connect(primaryHeaders, "primary-code");
    await requests()
      .post(`${apiPath}/consent/complete`)
      .set(secondHeaders)
      .send(consent)
      .expect(403);
    await requests()
      .post(`${apiPath}/consent/complete`)
      .set(primaryHeaders)
      .send({ ...consent, browserProof: "incorrect" })
      .expect(403);
    await requests()
      .post(`${apiPath}/consent/complete`)
      .set(primaryHeaders)
      .send(consent)
      .expect(201);
    await requests()
      .post(`${apiPath}/consent/complete`)
      .set(primaryHeaders)
      .send(consent)
      .expect(409);
    const secondConsent = await connect(secondHeaders, "second-code");
    await requests()
      .post(`${apiPath}/consent/complete`)
      .set(secondHeaders)
      .send(secondConsent)
      .expect(201);
    const configure = (actor: Record<string, string>, suffix: string) =>
      requests()
        .put(`${apiPath}/destination`)
        .set(actor)
        .send({
          folderId: folderPrefix + suffix,
          template: DEFAULT_DRIVE_FILING_TEMPLATE,
          mode: "manual",
          expectedRevision: null,
        })
        .expect(200);
    const primarySettings = await configure(primaryHeaders, "shared");
    const secondSettings = await configure(secondHeaders, "external");
    expect(primarySettings.body.destination.folder.sharedDrive).toBe(true);
    expect(secondSettings.body.destination.folder.id).toBe(folderPrefix + "external");

    const sourcePath = `${apiPath}/sources/vendor-bill/${sourceId}`;
    const preview = await requests().get(`${sourcePath}/preview`).set(primaryHeaders).expect(200);
    const submission = {
      revision: preview.body.revision,
      destinationRevision: preview.body.destinationRevision,
      files: ["original"],
    };
    const [first, replay] = await Promise.all([
      requests().post(sourcePath).set(primaryHeaders).send(submission).expect(201),
      requests().post(sourcePath).set(primaryHeaders).send(submission).expect(201),
    ]);
    expect(first.body).toEqual(replay.body);
    expect(first.body).toHaveLength(1);
    expect(first.body[0].status).toBe("pending");
    await requests()
      .post(sourcePath)
      .set(secondHeaders)
      .send({ ...submission, destinationRevision: secondSettings.body.destination.revision })
      .expect(404);
    expect((await requests().get(sourcePath).set(secondHeaders).expect(200)).body).toEqual([]);
  });

  it("allows source preview for authorized viewers but restricts destination management", async () => {
    const role = await prisma.role.create({ data: { tenantId, name: randomUUID() } });
    const user = await prisma.user.create({
      data: {
        email: `drive-reader-${randomUUID()}@example.invalid`,
        name: "Synthetic Drive Reader",
        status: "ACTIVE",
        passwordHash: "synthetic",
      },
    });
    await prisma.membership.create({ data: { tenantId, userId: user.id, roleId: role.id } });
    await prisma.workspaceMembership.create({
      data: { workspaceId: primary, userId: user.id, role: "MEMBER", status: "ACTIVE" },
    });
    await prisma.rolePermissionGrant.createMany({
      data: permissions.map((permissionKey) => ({
        tenantId,
        roleId: role.id,
        permissionKey,
        effect: "ALLOW",
      })),
    });
    const reader = headers(user.id, primary, user.email);
    await requests().get(`${apiPath}/settings`).set(reader).expect(200);
    await requests().post(`${apiPath}/consent`).set(reader).expect(403);
    await requests().post(`${apiPath}/picker`).set(reader).expect(403);
    await requests().delete(`${apiPath}/connection`).set(reader).expect(403);

    await prisma.rolePermissionGrant.deleteMany({
      where: { tenantId, roleId: role.id, permissionKey: "purchasing.write" },
    });
    await requests().get(`${apiPath}/sources/vendor-bill/${sourceId}`).set(reader).expect(403);
  });
});
