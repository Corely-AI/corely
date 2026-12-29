import { randomUUID } from "node:crypto";
import type { INestApplication } from "@nestjs/common";
import { Test, type TestingModule } from "@nestjs/testing";
import { EnvService, validateEnv } from "@corely/config";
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
import {
  GoogleSheetsRegisterService,
  SHEET_SOURCES,
} from "../application/google-sheets-register.service";
import { GoogleSheetsRegisterModule } from "../google-sheets-register.module";
import { SheetRegisterStore } from "../infrastructure/prisma/sheet-register-store";
import {
  GoogleSheetsClient,
  type SheetGrid,
  type SheetWriteCell,
} from "../infrastructure/providers/google-sheets-client";
import type { RegisterSourceReader } from "../public/register-source";

vi.setConfig({ hookTimeout: 240_000, testTimeout: 60_000 });
const apiPath = "/integrations/google-sheets";
const source = { kind: "vendor-bill" as const, id: "synthetic-bill" };
const endpoint = `${apiPath}/sources/${source.kind}/${source.id}`;
const ownerEmail = `sheets-${randomUUID()}@example.invalid`;
const labels = { approved: "Reviewed", posted: "Posted", paid: "Paid" };
const columns = {
  type: 0,
  category: 1,
  reference: 2,
  received: 3,
  amount: 4,
  currency: 5,
  status: 6,
  link: null,
};
const names = ["Type", "Category", "Ref", "Received", "Amount", "Currency", "Decision"];
const literal = (value: string | number | boolean) => {
  const part =
    typeof value === "number"
      ? { numberValue: value }
      : typeof value === "boolean"
        ? { boolValue: value }
        : { stringValue: value };
  return { userEnteredValue: part, effectiveValue: part };
};

describe("Google Sheets register HTTP boundary (PostgreSQL and fake Google)", () => {
  let db: PostgresTestDb | undefined;
  let prisma: PrismaService;
  let module: TestingModule;
  let app: INestApplication;
  let tenantId: string;
  let ownerId: string;
  let primary: string;
  let secondary: string;
  const makeBook = (workbook: string): SheetGrid => ({
    workbook,
    tab: "Register",
    columnCount: 20,
    rowCount: 100,
    markers: [],
    protected: [],
    rows: new Map([[0, new Map(names.map((name, column) => [column, literal(name)]))]]),
  });
  const a = makeBook("Book A");
  const b = makeBook("Book B");
  const write = vi.fn(
    async (
      _: string,
      target: { workbookId: string },
      input: { row: number; marker: string; metadataId: number; insert: SheetWriteCell[] | null }
    ) => {
      const grid = target.workbookId === "book_a" ? a : b;
      if (input.insert)
        grid.rows.set(
          input.row,
          new Map(input.insert.map(({ column, value }) => [column, literal(value)]))
        );
      grid.markers.push({ row: input.row, marker: input.marker, metadataId: input.metadataId });
    }
  );
  const api = () => request(app.getHttpServer());

  function headers(userId: string, workspaceId: string, email = ownerEmail) {
    const access = module
      .get<TokenServicePort>(TOKEN_SERVICE_TOKEN, { strict: false })
      .generateAccessToken({ userId, email, tenantId, roleIds: [] });
    return { authorization: `Bearer ${access}`, [HEADER_WORKSPACE_ID]: workspaceId };
  }

  async function consent(actor: Record<string, string>, code: string) {
    const start = await api().post(`${apiPath}/consent`).set(actor).expect(201);
    expect(start.headers["cache-control"]).toBe("no-store");
    const google = new URL(start.body.consentUrl);
    expect(google.searchParams.get("scope")).toContain("/auth/drive.file");
    const callback = await api()
      .get(`${apiPath}/callback`)
      .query({ code, state: google.searchParams.get("state") })
      .expect(303);
    const target = new URL(callback.headers.location);
    return {
      ticket: new URLSearchParams(target.hash.slice(1)).get("sheetTicket"),
      browserProof: start.body.browserProof,
    };
  }

  async function configure(actor: Record<string, string>, workbookId: string) {
    const sheet = { workbookId, tabId: 1, headerRow: 1 };
    const inspected = await api().post(`${apiPath}/headers`).set(actor).send(sheet).expect(201);
    return api()
      .put(`${apiPath}/mapping`)
      .set(actor)
      .send({
        ...sheet,
        columns,
        labels,
        expectedVersion: null,
        headersVersion: inspected.body.headersVersion,
      })
      .expect(200);
  }

  beforeAll(async () => {
    const local = process.env.GOOGLE_SHEETS_TEST_DATABASE_URL;
    if (local) {
      const url = new URL(local);
      if (!["127.0.0.1", "localhost"].includes(url.hostname) || !url.port)
        throw new Error("Use a disposable local PostgreSQL database for this test.");
      vi.stubEnv("DATABASE_URL", local);
      prisma = new PrismaService();
    } else {
      db = await createTestDb();
      prisma = db.client;
    }
    vi.stubEnv("GOOGLE_SHEETS_OAUTH_CLIENT_ID", "test-sheets-client");
    vi.stubEnv("GOOGLE_SHEETS_OAUTH_CLIENT_SECRET", "test-sheets-secret");
    vi.stubEnv(
      "GOOGLE_SHEETS_OAUTH_REDIRECT_URI",
      "https://api.example.invalid/integrations/google-sheets/callback"
    );
    vi.stubEnv("WEB_BASE_URL", "https://app.example.invalid");
    const used = new Set<string>();
    vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
      if (input === "https://oauth2.googleapis.com/token") {
        const fields = new URLSearchParams(String(init?.body));
        if (fields.get("grant_type") === "authorization_code") {
          const code = fields.get("code");
          if (!code || used.has(code))
            return Response.json({ error: "invalid_grant" }, { status: 400 });
          used.add(code);
        }
        return Response.json({
          access_token: "test-access",
          refresh_token: "test-refresh",
          scope: "https://www.googleapis.com/auth/drive.file",
        });
      }
      if (input === "https://openidconnect.googleapis.com/v1/userinfo")
        return Response.json({
          sub: "fake-sheets-account",
          email: "finance@example.invalid",
          email_verified: true,
        });
      throw new Error("Unexpected request to a remote provider in a synthetic test");
    });
    const billSource: RegisterSourceReader = {
      kind: source.kind,
      async read(scope, id) {
        return scope.workspaceId === primary && id === source.id
          ? {
              identity: "approved-revision",
              type: "Invoice",
              category: "Purchasing",
              reference: "=4+5",
              received: "2026-12-31",
              minor: 5008,
              scale: 2,
              currency: "EUR",
              status: "approved",
              path: "/purchasing/vendor-bills/synthetic-bill",
            }
          : null;
      },
    };
    module = await Test.createTestingModule({ imports: [GoogleSheetsRegisterModule] })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .overrideProvider(EnvService)
      .useValue(new EnvService(validateEnv(process.env)))
      .overrideProvider(GcsObjectStorageAdapter)
      .useValue(new FakeObjectStoragePort())
      .overrideProvider(TenantEntitlementService)
      .useValue({ getTenantEntitlement: async () => ({ isAppEnabled: () => true }) })
      .overrideProvider(SHEET_SOURCES)
      .useValue([billSource])
      .overrideProvider(GoogleSheetsClient)
      .useValue({ grid: async (_: string, id: string) => (id === "book_a" ? a : b), write })
      .compile();
    app = module.createNestApplication();
    app.useGlobalFilters(new ProblemDetailsExceptionFilter());
    await app.listen(0, "127.0.0.1");

    const owner = await module
      .get(SignUpUseCase)
      .execute(buildSignUpInput({ email: ownerEmail, idempotencyKey: ownerEmail }));
    ({ tenantId, userId: ownerId } = owner);
    const create = module.get(CreateWorkspaceUseCase, { strict: false });
    const workspace = async (name: string) =>
      (await create.execute({ tenantId, userId: ownerId, kind: "COMPANY", name })).workspace.id;
    primary = await workspace("Synthetic register A");
    secondary = await workspace("Synthetic register B");
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    await app?.close();
    await db?.down();
    await stopSharedContainer();
  });

  it("isolates OAuth consent and register mappings and publishes once under concurrent replay", async () => {
    await api().get(`${apiPath}/settings`).expect(401);
    const actor = headers(ownerId, primary);
    const other = headers(ownerId, secondary);
    const proof = await consent(actor, "primary-code");
    await api().post(`${apiPath}/consent/complete`).set(other).send(proof).expect(403);
    await api().post(`${apiPath}/consent/complete`).set(actor).send(proof).expect(201);
    await api().post(`${apiPath}/consent/complete`).set(actor).send(proof).expect(409);
    await api()
      .post(`${apiPath}/consent/complete`)
      .set(other)
      .send(await consent(other, "secondary-code"))
      .expect(201);
    const [main, second] = await Promise.all([
      configure(actor, "book_a"),
      configure(other, "book_b"),
    ]);
    expect(main.body.mapping.workbook).toBe("Book A");
    expect(second.body.mapping.workbook).toBe("Book B");
    await api().get(`${endpoint}/preview`).set(other).expect(404);
    const preview = await api().get(`${endpoint}/preview`).set(actor).expect(200);
    const command = { snapshot: preview.body.snapshot, action: "append" };
    const [first, replay] = await Promise.all([
      api().post(endpoint).set(actor).send(command).expect(201),
      api().post(endpoint).set(actor).send(command).expect(201),
    ]);
    expect(first.body).toEqual(replay.body);
    expect(first.body.outcome).toBe("pending");
    const scope = { tenantId, workspaceId: primary };
    const [job] = await module.get(SheetRegisterStore).jobs(scope, source);
    await module.get(GoogleSheetsRegisterService).deliver(scope, source, job.id);
    await module.get(GoogleSheetsRegisterService).deliver(scope, source, job.id);
    const history = await api().get(endpoint).set(actor).expect(200);
    expect(history.body).toHaveLength(1);
    expect(history.body[0].outcome).toBe("published");
    expect(write).toHaveBeenCalledTimes(1);
    expect(b.markers).toHaveLength(0);
  });

  it("permits integration settings reads but denies management and source replay without permission", async () => {
    const role = await prisma.role.create({ data: { tenantId, name: randomUUID() } });
    const user = await prisma.user.create({
      data: {
        email: `reader-${randomUUID()}@example.invalid`,
        name: "Synthetic reader",
        status: "ACTIVE",
        passwordHash: "synthetic",
      },
    });
    await prisma.membership.create({ data: { tenantId, userId: user.id, roleId: role.id } });
    await prisma.workspaceMembership.create({
      data: { workspaceId: primary, userId: user.id, role: "MEMBER", status: "ACTIVE" },
    });
    await prisma.rolePermissionGrant.create({
      data: {
        tenantId,
        roleId: role.id,
        permissionKey: "settings.integrations.read",
        effect: "ALLOW",
      },
    });
    const reader = headers(user.id, primary, user.email);
    await api().get(`${apiPath}/settings`).set(reader).expect(200);
    await api().post(`${apiPath}/consent`).set(reader).expect(403);
    await api()
      .post(`${apiPath}/headers`)
      .set(reader)
      .send({ workbookId: "book_a", tabId: 1, headerRow: 1 })
      .expect(403);
    await api()
      .post(endpoint)
      .set(reader)
      .send({ snapshot: "1".repeat(64), action: "append" })
      .expect(403);
  });
});
