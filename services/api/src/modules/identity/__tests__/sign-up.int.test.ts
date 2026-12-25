import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { type PostgresTestDb, createTestDb, stopSharedContainer } from "@corely/testkit";
import { PrismaService } from "@corely/data";
import type { TransactionContext } from "@corely/kernel";
import { Test, type TestingModule } from "@nestjs/testing";
import { TenantEntitlementsService } from "../../platform-entitlements";
import { EnableAppUseCase } from "../../platform/public";
import { ListAppLaunchesUseCase } from "../../platform/application/use-cases/list-app-launches.usecase";
import {
  APP_INVOICE_LAUNCH_ENABLED_TOKEN,
  APP_LAUNCH_ORIGINS_TOKEN,
} from "../../platform/application/ports/app-launch-origins.port";
import { CreateWorkspaceUseCase } from "../../workspaces/application/use-cases/create-workspace.usecase";
import { PilotSetupUseCase } from "../../workspaces/application/use-cases/pilot-setup.usecase";
import { IdentityModule } from "../identity.module";
import { SignUpUseCase } from "../application/use-cases/sign-up.usecase";
import { CreateTenantUseCase } from "../application/use-cases/create-tenant.usecase";
import { PLATFORM_PERMISSION_KEYS } from "../application/policies/platform-permissions.policy";
import { AUDIT_PORT_TOKEN, type AuditPort } from "../application/ports/audit.port";
import {
  ROLE_PERMISSION_GRANT_REPOSITORY_TOKEN,
  type RolePermissionGrantRepositoryPort,
} from "../application/ports/role-permission-grant-repository.port";
import {
  PASSWORD_RESET_EMAIL_PORT,
  type PasswordResetEmailPort,
} from "../application/ports/password-reset-email.port";
import {
  TENANT_REPOSITORY_TOKEN,
  type TenantRepositoryPort,
} from "../application/ports/tenant-repository.port";
import {
  USER_REPOSITORY_TOKEN,
  type UserRepositoryPort,
} from "../application/ports/user-repository.port";
import { ConflictError } from "../../../shared/errors/domain-errors";
import { buildSignUpInput } from "../testkit/builders/build-signup-input";

vi.setConfig({ hookTimeout: 120_000, testTimeout: 120_000 });

const appPaths = {
  invoices: "/invoices",
  expenses: "/expenses",
  booking: "/booking/bookings",
  sign: "/sign",
  parties: "/customers",
  crm: "/crm/deals",
};

describe("Organization provisioning integration (Postgres)", () => {
  let db: PostgresTestDb;
  let prisma: PrismaService;
  let useCase: SignUpUseCase;
  let module: TestingModule;

  beforeAll(async () => {
    db = await createTestDb();
    prisma = db.client;

    module = await Test.createTestingModule({ imports: [IdentityModule] })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .overrideProvider(PASSWORD_RESET_EMAIL_PORT)
      .useValue({ send: async () => {} } satisfies PasswordResetEmailPort)
      .overrideProvider(APP_LAUNCH_ORIGINS_TOKEN)
      .useValue({ legacy: "https://app.example.test" })
      .overrideProvider(APP_INVOICE_LAUNCH_ENABLED_TOKEN)
      .useValue(false)
      .compile();
    await module.init();
    useCase = module.get(SignUpUseCase);
  });

  beforeEach(async () => {
    await db.reset();
  });

  afterAll(async () => {
    await module?.close();
    if (db) {
      await db.down();
    }
    await stopSharedContainer();
  });

  it("creates a new user and stores it in the database", async () => {
    const input = buildSignUpInput({
      email: "newuser@example.com",
      password: "password123",
      tenantName: "Test Company",
      idempotencyKey: "signup-test-1",
    });

    const result = await useCase.execute(input);

    // Verify the response
    expect(result.userId).toBeDefined();
    expect(result.email).toBe("newuser@example.com");
    expect(result.tenantId).toBeDefined();
    expect(result.tenantName).toBe("Test Company");
    expect(result.membershipId).toBeDefined();
    expect(result.accessToken).toBeDefined();
    expect(result.refreshToken).toBeDefined();

    // Verify user was created in the database
    const user = await prisma.user.findUnique({
      where: { id: result.userId },
    });
    expect(user).not.toBeNull();
    expect(user?.email).toBe("newuser@example.com");
    expect(user?.passwordHash).toBeDefined();
    expect(user?.passwordHash).not.toBe("password123"); // Should be hashed

    // Verify tenant was created
    const tenant = await prisma.tenant.findUnique({
      where: { id: result.tenantId },
    });
    expect(tenant).not.toBeNull();
    expect(tenant?.name).toBe("Test Company");
    expect(tenant?.slug).toBe("test-company");

    // Verify membership was created
    const membership = await prisma.membership.findUnique({
      where: { id: result.membershipId },
    });
    expect(membership).not.toBeNull();
    expect(membership?.userId).toBe(result.userId);
    expect(membership?.tenantId).toBe(result.tenantId);

    // Verify role was created
    const role = await prisma.role.findUnique({
      where: { id: membership!.roleId },
    });
    expect(role).not.toBeNull();
    expect(role?.systemKey).toBe("OWNER");
    expect(role?.name).toBe("Owner");

    // Verify refresh token was created
    const refreshTokens = await prisma.refreshToken.findMany({
      where: { userId: result.userId },
    });
    expect(refreshTokens).toHaveLength(1);
    expect(refreshTokens[0].tenantId).toBe(result.tenantId);

    // Verify outbox events were created
    const outboxEvents = await prisma.outboxEvent.findMany({
      where: { tenantId: result.tenantId },
    });
    expect(outboxEvents.length).toBeGreaterThanOrEqual(3);
    const eventTypes = outboxEvents.map((e) => e.eventType);
    expect(eventTypes).toContain("identity.user.created");
    expect(eventTypes).toContain("identity.tenant.created");
    expect(eventTypes).toContain("identity.membership.created");

    // Verify audit log was created
    const auditLogs = await prisma.auditLog.findMany({
      where: { tenantId: result.tenantId, action: "identity.sign_up" },
    });
    expect(auditLogs).toHaveLength(1);
    expect(auditLogs[0].action).toBe("identity.sign_up");
    expect(auditLogs[0].entityId).toBe(result.userId);
  });

  it.each(["PERSONAL", "COMPANY"] as const)(
    "provides the included App Center destinations after %s workspace setup",
    async (kind) => {
      const owner = await useCase.execute(
        buildSignUpInput({
          email: `${kind.toLowerCase()}-apps@example.test`,
          tenantName: `${kind} Apps`,
          idempotencyKey: `${kind}-signup-apps`,
        })
      );
      const { tenantId, userId } = owner;
      const installs = await prisma.tenantAppInstall.findMany({
        where: { tenantId, enabled: true },
      });
      expect(installs.map(({ appId }) => appId)).toEqual(
        expect.arrayContaining(Object.keys(appPaths))
      );
      const { workspace } = await module.get(CreateWorkspaceUseCase).execute({
        tenantId,
        userId,
        name: `${kind} workspace`,
        kind,
      });
      expect(workspace.publicEnabled).toBe(false);

      const membership = await prisma.membership.findUniqueOrThrow({
        where: { id: owner.membershipId },
      });
      const grants = await prisma.rolePermissionGrant.findMany({
        where: { tenantId, roleId: membership.roleId, effect: "ALLOW" },
      });
      const launches = await module.get(ListAppLaunchesUseCase).execute({
        tenantId,
        userId,
        workspaceId: workspace.id,
        permissions: grants.map((grant) => grant.permissionKey),
        surfaceId: "platform",
        surfaceResolutionSource: "fallback",
        surfaceHeaderMismatch: false,
        scope: "web",
        route: "/menu/launches",
      });
      for (const [appId, path] of Object.entries(appPaths)) {
        expect(launches.find((item) => item.appId === appId)?.directory?.destination?.path).toBe(
          path
        );
      }
    }
  );

  it("preserves an existing tenant's disabled app when a newly registered member joins", async () => {
    const owner = await useCase.execute(
      buildSignUpInput({
        email: "workspace-owner@example.test",
        idempotencyKey: "invite-owner-signup",
      })
    );
    const { tenantId, userId } = owner;
    const { workspace } = await module.get(CreateWorkspaceUseCase).execute({
      tenantId,
      userId,
      name: "Existing workspace",
      kind: "COMPANY",
    });
    const entitlements = module.get(TenantEntitlementsService);
    await entitlements.updateAppEnablement(tenantId, "crm", false, userId);

    const email = "workspace-invitee@example.test";
    const invitations = module.get(PilotSetupUseCase);
    const { invite } = await invitations.invite(workspace.id, email, { tenantId, userId });
    const invitee = await useCase.execute(
      buildSignUpInput({ email, tenantName: "Invitee team", idempotencyKey: "invitee-signup" })
    );
    const joined = await invitations.accept(invite.token, {
      tenantId: invitee.tenantId,
      userId: invitee.userId,
    });

    expect(joined).toMatchObject({ tenantId, workspaceId: workspace.id });
    expect((await entitlements.getEntitlements(tenantId)).apps).toContainEqual(
      expect.objectContaining({ appId: "crm", enabled: false })
    );
    expect((await entitlements.getEntitlements(invitee.tenantId)).apps).toContainEqual(
      expect.objectContaining({ appId: "crm", enabled: true })
    );
  });

  it("rolls back host provisioning when the final audit write fails and allows retry", async () => {
    const owner = await useCase.execute(buildSignUpInput({ email: "host-rollback@example.test" }));
    const role = await prisma.role.create({ data: { tenantId: null, name: "Synthetic host" } });
    const grants = module.get<RolePermissionGrantRepositoryPort>(
      ROLE_PERMISSION_GRANT_REPOSITORY_TOKEN
    );
    await grants.replaceAll(null, role.id, [
      { key: PLATFORM_PERMISSION_KEYS.tenants.write, effect: "ALLOW" },
    ]);
    const ctx = { tenantId: null, userId: owner.userId, roles: [role.id] };
    const input = {
      name: "Synthetic retry",
      slug: "synthetic-retry",
      notes: "Synthetic tenant notes",
      idempotencyKey: "create-synthetic-retry",
    };
    const snapshotProvisioning = () =>
      prisma.$transaction([
        prisma.tenantAppInstall.findMany({ orderBy: { id: "asc" } }),
        prisma.tenantFeatureOverride.findMany({ orderBy: { id: "asc" } }),
        prisma.role.findMany({ orderBy: { id: "asc" } }),
        prisma.rolePermissionGrant.findMany({ orderBy: { id: "asc" } }),
        prisma.extKv.findMany({ orderBy: { id: "asc" } }),
        prisma.auditLog.findMany({ orderBy: { id: "asc" } }),
        prisma.outboxEvent.findMany({ orderBy: { id: "asc" } }),
        prisma.idempotencyKey.findMany({ orderBy: { id: "asc" } }),
      ]);
    const beforeFailure = await snapshotProvisioning();
    const audit = vi
      .spyOn(module.get<AuditPort>(AUDIT_PORT_TOKEN), "write")
      .mockRejectedValueOnce(new Error("Synthetic audit failure"));
    const createTenant = module.get(CreateTenantUseCase);
    try {
      await expect(createTenant.execute(input, ctx)).rejects.toThrow("Synthetic audit failure");
      expect(await prisma.tenant.findUnique({ where: { slug: input.slug } })).toBeNull();
      expect(await snapshotProvisioning()).toEqual(beforeFailure);
      const { tenant } = await createTenant.execute(input, ctx);
      expect(
        await prisma.tenantAppInstall.findMany({
          where: { tenantId: tenant.id },
          orderBy: { appId: "asc" },
          select: { appId: true, enabled: true },
        })
      ).toEqual([
        { appId: "crm", enabled: true },
        { appId: "parties", enabled: true },
      ]);
      expect(
        (await module.get(TenantEntitlementsService).getEntitlements(tenant.id)).apps
      ).toContainEqual(expect.objectContaining({ appId: "crm", enabled: true }));
      expect((await createTenant.execute(input, ctx)).tenant.id).toBe(tenant.id);
    } finally {
      audit.mockRestore();
    }
  });

  it("rolls back signup and partial app installs when provisioning fails", async () => {
    const input = buildSignUpInput({
      email: "rollback-signup@example.test",
      tenantName: "Rollback Signup",
      idempotencyKey: "rollback-app-provisioning",
    });
    const enable = module.get(EnableAppUseCase);
    const execute = enable.execute.bind(enable);
    const fail = vi.spyOn(enable, "execute").mockImplementation(async (command, tx) => {
      if (command.appId === "crm") {
        await execute(command, tx);
        throw new Error("App provisioning unavailable");
      }
      return execute(command, tx);
    });
    try {
      await expect(useCase.execute(input)).rejects.toThrow("App provisioning unavailable");
    } finally {
      fail.mockRestore();
    }

    expect(await prisma.tenant.findUnique({ where: { slug: "rollback-signup" } })).toBeNull();
    expect(await prisma.user.findUnique({ where: { email: input.email } })).toBeNull();
    const retry = await useCase.execute(input);
    const installed = await prisma.tenantAppInstall.findMany({
      where: { tenantId: retry.tenantId },
      select: { appId: true },
    });
    expect(installed.map(({ appId }) => appId).sort()).toEqual(Object.keys(appPaths).sort());
  });

  it("is idempotent - returns same result for duplicate idempotency key", async () => {
    const input = buildSignUpInput({
      email: "idempotent@example.com",
      password: "password123",
      tenantName: "Idempotent Test",
      idempotencyKey: "same-key-123",
    });

    const first = await useCase.execute(input);
    const second = await useCase.execute(input);

    // Results should be identical
    expect(second.userId).toBe(first.userId);
    expect(second.tenantId).toBe(first.tenantId);
    expect(second.membershipId).toBe(first.membershipId);
    expect(second.email).toBe(first.email);

    // Should only have one user in the database
    const users = await prisma.user.findMany({
      where: { email: "idempotent@example.com" },
    });
    expect(users).toHaveLength(1);

    // Should only have one tenant
    const tenants = await prisma.tenant.findMany({
      where: { id: first.tenantId },
    });
    expect(tenants).toHaveLength(1);

    // Verify idempotency record was stored
    const idemRows = await prisma.idempotencyKey.findMany({
      where: { key: "same-key-123" },
    });
    expect(idemRows).toHaveLength(1);
  });

  it("rejects duplicate email addresses", async () => {
    const firstInput = buildSignUpInput({
      email: "duplicate@example.com",
      password: "password123",
      tenantName: "First Company",
      idempotencyKey: "first-signup",
    });

    await useCase.execute(firstInput);

    const secondInput = buildSignUpInput({
      email: "duplicate@example.com",
      password: "password456",
      tenantName: "Second Company",
      idempotencyKey: "second-signup",
    });

    await expect(useCase.execute(secondInput)).rejects.toThrow(
      "User with this email already exists"
    );

    // Should still only have one user
    const users = await prisma.user.findMany({
      where: { email: "duplicate@example.com" },
    });
    expect(users).toHaveLength(1);
  });

  it("stores user with optional name field", async () => {
    const input = buildSignUpInput({
      email: "withname@example.com",
      password: "password123",
      tenantName: "Name Test Company",
      userName: "John Doe",
      idempotencyKey: "name-test-1",
    });

    const result = await useCase.execute(input);

    const user = await prisma.user.findUnique({
      where: { id: result.userId },
    });
    expect(user?.name).toBe("John Doe");
  });

  it("creates a unique tenant slug when the derived slug already exists", async () => {
    const first = await useCase.execute(
      buildSignUpInput({
        email: "slug-one@example.com",
        password: "password123",
        tenantName: "Acme Team",
        idempotencyKey: "slug-test-1",
      })
    );

    const second = await useCase.execute(
      buildSignUpInput({
        email: "slug-two@example.com",
        password: "password123",
        tenantName: "Acme Team",
        idempotencyKey: "slug-test-2",
      })
    );

    const tenants = await prisma.tenant.findMany({
      where: { id: { in: [first.tenantId, second.tenantId] } },
      orderBy: { createdAt: "asc" },
    });

    expect(tenants).toHaveLength(2);
    expect(tenants[0]?.slug).toBe("acme-team");
    expect(tenants[1]?.slug).toBe("acme-team-2");
  });

  describe("concurrent signups", () => {
    /** Holds every signup at `method` until all of them have read the same state. */
    const alignFirstReads = <K extends string>(
      repo: Record<K, (value: string, tx?: TransactionContext) => Promise<unknown>>,
      method: K,
      count: number
    ) => {
      const original = repo[method].bind(repo);
      let arrived = 0;
      let release = () => {};
      const allArrived = new Promise<void>((resolve) => (release = resolve));
      const spy = vi.spyOn(repo as Record<string, typeof original>, method);
      spy.mockImplementation(async (value, tx) => {
        const result = await original(value, tx);
        arrived += 1;
        if (arrived === count) {
          release();
        }
        await allArrived;
        return result;
      });
      return spy;
    };

    const countSignUpRecords = async () => ({
      tenants: await prisma.tenant.count(),
      users: await prisma.user.count(),
      memberships: await prisma.membership.count(),
      refreshTokens: await prisma.refreshToken.count(),
      audits: await prisma.auditLog.count({ where: { action: "identity.sign_up" } }),
      idempotencyKeys: await prisma.idempotencyKey.count({
        where: { actionKey: "identity.sign_up" },
      }),
      tenantEvents: await prisma.outboxEvent.count({
        where: { eventType: "identity.tenant.created" },
      }),
    });
    type SignUpRecords = Awaited<ReturnType<typeof countSignUpRecords>>;
    // `db.reset()` keeps identity records, so compare with the counts before the test.
    const withAccounts = (before: SignUpRecords, accounts: number) =>
      Object.fromEntries(Object.entries(before).map(([key, value]) => [key, value + accounts]));

    it("gives every same-name signup its own tenant and slug", async () => {
      const count = 5;
      const before = await countSignUpRecords();
      const reads = alignFirstReads(
        module.get<TenantRepositoryPort>(TENANT_REPOSITORY_TOKEN),
        "findBySlug",
        count
      );
      try {
        const results = await Promise.allSettled(
          Array.from({ length: count }, (_, index) =>
            useCase.execute(
              buildSignUpInput({
                email: `same-name-${index}@example.test`,
                tenantName: "Jane Doe",
                idempotencyKey: `same-name-${index}`,
              })
            )
          )
        );

        expect(results.filter(({ status }) => status === "rejected")).toEqual([]);
        const tenantIds = results.flatMap((result) =>
          result.status === "fulfilled" ? [result.value.tenantId] : []
        );
        const tenants = await prisma.tenant.findMany({ where: { id: { in: tenantIds } } });
        const slugs = tenants.map(({ slug }) => slug);
        expect(new Set(slugs).size).toBe(count);
        expect(slugs.filter((slug) => slug === "jane-doe")).toHaveLength(1);
        expect(slugs.every((slug) => /^jane-doe(-[0-9a-f]{8})?$/.test(slug))).toBe(true);
        // Exactly one set of records per account: lost attempts left nothing behind.
        expect(await countSignUpRecords()).toEqual(withAccounts(before, count));
      } finally {
        reads.mockRestore();
      }
    });

    it.each([
      ["the same name", ["Kim Lee", "Kim Lee", "Kim Lee"]],
      ["different names", ["Ana Lee", "Ben Lee", "Cem Lee"]],
    ])("creates one account for a duplicate email with %s", async (label, names) => {
      const email = `duplicate-${label.replaceAll(" ", "-")}@example.test`;
      const before = await countSignUpRecords();
      const reads = alignFirstReads(
        module.get<UserRepositoryPort>(USER_REPOSITORY_TOKEN),
        "findByEmail",
        names.length
      );
      try {
        const results = await Promise.allSettled(
          names.map((tenantName, index) =>
            useCase.execute(
              buildSignUpInput({ email, tenantName, idempotencyKey: `${email}-${index}` })
            )
          )
        );

        const rejected = results.filter((result) => result.status === "rejected");
        expect(rejected).toHaveLength(names.length - 1);
        for (const { reason } of rejected) {
          expect(reason).toBeInstanceOf(ConflictError);
          expect(reason).toMatchObject({
            code: "conflict",
            message: "User with this email already exists",
          });
        }
        expect(await countSignUpRecords()).toEqual(withAccounts(before, 1));
      } finally {
        reads.mockRestore();
      }
    });

    it("keeps one saved response when different requests share a key", async () => {
      const inputs = ["first", "second"].map((name) =>
        buildSignUpInput({
          email: `shared-key-${name}@example.test`,
          tenantName: "Shared Key",
          idempotencyKey: "shared-key",
        })
      );
      const before = await countSignUpRecords();
      const reads = alignFirstReads(
        module.get<TenantRepositoryPort>(TENANT_REPOSITORY_TOKEN),
        "findBySlug",
        inputs.length
      );
      try {
        const results = await Promise.allSettled(inputs.map((input) => useCase.execute(input)));

        const winner = results.findIndex(({ status }) => status === "fulfilled");
        const [created, other] = [results[winner], results[1 - winner]];
        expect(other).toMatchObject({
          status: "rejected",
          reason: { code: "idempotency_key_reused" },
        });
        expect(await countSignUpRecords()).toEqual(withAccounts(before, 1));
        expect(await useCase.execute(inputs[winner])).toEqual(
          created?.status === "fulfilled" && created.value
        );
      } finally {
        reads.mockRestore();
      }
    });

    it("returns one account and one response for identical requests", async () => {
      const input = buildSignUpInput({
        email: "identical@example.test",
        tenantName: "Identical",
        idempotencyKey: "identical",
      });
      const before = await countSignUpRecords();
      const reads = alignFirstReads(
        module.get<TenantRepositoryPort>(TENANT_REPOSITORY_TOKEN),
        "findBySlug",
        3
      );
      try {
        const [first, ...others] = await Promise.all(
          Array.from({ length: 3 }, () => useCase.execute(input))
        );

        expect(others).toEqual([first, first]);
        expect(await countSignUpRecords()).toEqual(withAccounts(before, 1));
      } finally {
        reads.mockRestore();
      }
    });
  });

  it.each([
    ["another email", { email: "replay-other@example.test" }],
    ["a wrong password", { password: "different-password" }],
  ])("does not replay a saved signup for %s", async (label, change) => {
    const input = buildSignUpInput({
      email: `replay-${label.replaceAll(" ", "-")}@example.test`,
      idempotencyKey: `replay-${label}`,
    });
    const created = await useCase.execute(input);

    await expect(useCase.execute({ ...input, ...change })).rejects.toMatchObject({
      code: "idempotency_key_reused",
    });
    expect(await useCase.execute({ ...input, email: ` ${input.email.toUpperCase()} ` })).toEqual(
      created
    );
  });
});
