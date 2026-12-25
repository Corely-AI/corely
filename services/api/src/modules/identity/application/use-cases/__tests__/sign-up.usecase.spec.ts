import type { TransactionContext } from "@corely/kernel";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { SignUpUseCase } from "../sign-up.usecase";
import { FakeUserRepository } from "../../../testkit/fakes/fake-user-repo";
import { FakeTenantRepository } from "../../../testkit/fakes/fake-tenant-repo";
import { FakeMembershipRepository } from "../../../testkit/fakes/fake-membership-repo";
import { FakeRefreshTokenRepository } from "../../../testkit/fakes/fake-refresh-token-repo";
import { MockPasswordHasher } from "../../../testkit/mocks/mock-password-hasher";
import { MockTokenService } from "../../../testkit/mocks/mock-token-service";
import { MockOutbox } from "../../../testkit/mocks/mock-outbox";
import { MockAudit } from "../../../testkit/mocks/mock-audit";
import { MockIdempotencyStoragePort } from "@shared/testkit/mocks/mock-idempotency-port";
import { FakeIdGenerator } from "@shared/testkit/fakes/fake-id-generator";
import { FakeClock } from "@shared/testkit/fakes/fake-clock";
import { buildSignUpInput } from "../../../testkit/builders/build-signup-input";
import { ConflictError, ValidationError } from "@shared/errors/domain-errors";
import { TenantSlugTakenError } from "../../ports/tenant-repository.port";
import { FakeTenantRoleSeeder } from "../../../testkit/fakes/fake-tenant-role-seeder";

let useCase: SignUpUseCase;
let userRepo: FakeUserRepository;
let tenantRepo: FakeTenantRepository;
let membershipRepo: FakeMembershipRepository;
let refreshTokenRepo: FakeRefreshTokenRepository;
let outbox: MockOutbox;
let audit: MockAudit;
let idempotency: MockIdempotencyStoragePort;
let roleSeeder: FakeTenantRoleSeeder;
const transaction = {} as TransactionContext;
const provisionSignupApps = vi.fn().mockResolvedValue(undefined);

const setup = () => {
  provisionSignupApps.mockClear();
  userRepo = new FakeUserRepository();
  tenantRepo = new FakeTenantRepository();
  membershipRepo = new FakeMembershipRepository();
  refreshTokenRepo = new FakeRefreshTokenRepository();
  outbox = new MockOutbox();
  audit = new MockAudit();
  idempotency = new MockIdempotencyStoragePort();
  roleSeeder = new FakeTenantRoleSeeder();

  useCase = new SignUpUseCase(
    userRepo,
    tenantRepo,
    membershipRepo,
    new MockPasswordHasher(),
    new MockTokenService(),
    refreshTokenRepo,
    outbox,
    audit,
    idempotency,
    new FakeIdGenerator("id"),
    new FakeClock(new Date("2023-01-01T00:00:00.000Z")),
    roleSeeder,
    { provisionSignupApps },
    { withinTransaction: (work) => work(transaction) }
  );
};

beforeEach(() => setup());

describe("SignUpUseCase", () => {
  it("creates tenant, user, membership and side effects", async () => {
    const result = await useCase.execute(buildSignUpInput());

    expect(result.userId).toBeDefined();
    expect(provisionSignupApps).toHaveBeenCalledWith(result.tenantId, result.userId, transaction);
    expect(userRepo.users).toHaveLength(1);
    expect(tenantRepo.tenants).toHaveLength(1);
    expect(membershipRepo.memberships).toHaveLength(1);
    expect(refreshTokenRepo.tokens).toHaveLength(1);
    expect(audit.entries).toHaveLength(1);
    expect(outbox.events.map((e) => e.eventType)).toContain("identity.user.created");
  });

  it("is idempotent for the same key", async () => {
    const input = buildSignUpInput({ idempotencyKey: "same-key" });
    const first = await useCase.execute(input);
    const second = await useCase.execute(input);

    expect(second).toEqual(first);
    expect(provisionSignupApps).toHaveBeenCalledTimes(1);
    expect(userRepo.users).toHaveLength(1);
    expect(tenantRepo.tenants).toHaveLength(1);
    expect(membershipRepo.memberships).toHaveLength(1);
    expect(outbox.events.length).toBeGreaterThan(0);
  });

  it("replays for the same email in another format", async () => {
    const input = buildSignUpInput({ email: "user@example.com" });
    const first = await useCase.execute(input);

    expect(await useCase.execute({ ...input, email: " USER@example.com " })).toEqual(first);
  });

  it.each([
    ["another email", { email: "other@example.com" }],
    ["a wrong password", { password: "different-password" }],
  ])("rejects a used key with %s", async (_, change) => {
    const input = buildSignUpInput();
    await useCase.execute(input);

    const error = await useCase.execute({ ...input, ...change }).catch((reason) => reason);

    expect(error).toBeInstanceOf(ConflictError);
    expect(error.code).toBe("idempotency_key_reused");
    expect(userRepo.users).toHaveLength(1);
  });

  it("replays a signup that was saved after the first lookup", async () => {
    const input = buildSignUpInput();
    const first = await useCase.execute(input);
    const lock = vi.spyOn(idempotency, "lock");
    vi.spyOn(idempotency, "get").mockResolvedValueOnce(null);

    expect(await useCase.execute(input)).toEqual(first);
    expect(lock).toHaveBeenCalledWith("identity.sign_up", null, input.idempotencyKey, transaction);
    expect(userRepo.users).toHaveLength(1);
    expect(tenantRepo.tenants).toHaveLength(1);
  });

  it("checks the key again when a slug conflict starts another attempt", async () => {
    const winner = buildSignUpInput();
    const other = buildSignUpInput({ email: "other@example.com" });
    vi.spyOn(tenantRepo, "create").mockImplementationOnce(async () => {
      // The other request loses the slug, and this one commits before it tries again.
      await useCase.execute(winner);
      throw new TenantSlugTakenError();
    });

    await expect(useCase.execute(other)).rejects.toMatchObject({
      code: "idempotency_key_reused",
    });
    expect(userRepo.users.map((user) => user.getEmail().getValue())).toEqual([winner.email]);
    expect((await useCase.execute(winner)).email).toBe(winner.email);
  });

  it("rejects invalid email", async () => {
    await expect(
      useCase.execute(buildSignUpInput({ email: "bad", idempotencyKey: "v1" }))
    ).rejects.toBeInstanceOf(ValidationError);
    expect(userRepo.users).toHaveLength(0);
    expect(audit.entries).toHaveLength(0);
    expect(provisionSignupApps).not.toHaveBeenCalled();
  });

  it.each([
    ["Acme Team", "acme-team"],
    ["  Acme \t &  Team  ", "acme-team"],
    ["sales\\support", "salessupport"],
    [`${"a".repeat(49)} team`, "a".repeat(49)],
  ])("derives the slug for %j", async (tenantName, slug) => {
    await useCase.execute(buildSignUpInput({ tenantName }));

    expect(tenantRepo.tenants[0]?.getSlug()).toBe(slug);
  });

  it("uses an ID-based slug when the name has no usable characters", async () => {
    await useCase.execute(buildSignUpInput({ tenantName: "山田 太郎" }));

    expect(tenantRepo.tenants[0]?.getSlug()).toMatch(/^tenant-/);
  });

  it("retries with another slug when the slug is taken during the insert", async () => {
    const create = vi.spyOn(tenantRepo, "create").mockRejectedValueOnce(new TenantSlugTakenError());

    const result = await useCase.execute(buildSignUpInput({ tenantName: "Acme Team" }));

    expect(create).toHaveBeenCalledTimes(2);
    expect(tenantRepo.tenants).toHaveLength(1);
    expect(tenantRepo.tenants[0]?.getId()).toBe(result.tenantId);
    expect(tenantRepo.tenants[0]?.getSlug()).toMatch(/^acme-team-.+/);
  });

  it("stops after three slug conflicts", async () => {
    const create = vi.spyOn(tenantRepo, "create").mockRejectedValue(new TenantSlugTakenError());

    await expect(useCase.execute(buildSignUpInput())).rejects.toBeInstanceOf(ConflictError);

    expect(create).toHaveBeenCalledTimes(3);
    expect(userRepo.users).toHaveLength(0);
  });

  it("does not retry other failures", async () => {
    const create = vi.spyOn(tenantRepo, "create").mockRejectedValue(new Error("unavailable"));

    await expect(useCase.execute(buildSignUpInput())).rejects.toThrow("unavailable");

    expect(create).toHaveBeenCalledTimes(1);
  });
});
