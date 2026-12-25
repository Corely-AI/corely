import { describe, it, expect, beforeEach, vi } from "vitest";
import { SignInUseCase } from "../sign-in.usecase";
import { FakeUserRepository } from "../../../testkit/fakes/fake-user-repo";
import { FakeMembershipRepository } from "../../../testkit/fakes/fake-membership-repo";
import { FakeRefreshTokenRepository } from "../../../testkit/fakes/fake-refresh-token-repo";
import { MockPasswordHasher } from "../../../testkit/mocks/mock-password-hasher";
import { MockTokenService } from "../../../testkit/mocks/mock-token-service";
import { MockOutbox } from "../../../testkit/mocks/mock-outbox";
import { MockAudit } from "../../../testkit/mocks/mock-audit";
import { FakeIdGenerator } from "@shared/testkit/fakes/fake-id-generator";
import { FakeClock } from "@shared/testkit/fakes/fake-clock";
import { FakeTenantRepository } from "../../../testkit/fakes/fake-tenant-repo";
import { buildSignInInput } from "../../../testkit/builders/build-signin-input";
import { User } from "../../../domain/entities/user.entity";
import { Email } from "../../../domain/value-objects/email.vo";
import { Membership } from "../../../domain/entities/membership.entity";
import { Tenant } from "../../../domain/entities/tenant.entity";
import { ForbiddenError, UnauthorizedError, ValidationError } from "@shared/errors/domain-errors";

let useCase: SignInUseCase;
let userRepo: FakeUserRepository;
let membershipRepo: FakeMembershipRepository;
let refreshTokenRepo: FakeRefreshTokenRepository;
let outbox: MockOutbox;
let audit: MockAudit;
let passwordHasher: MockPasswordHasher;
let tenantRepo: FakeTenantRepository;

const seedUser = async () => {
  const email = Email.create("user@example.com");
  const passwordHash = await passwordHasher.hash("password123");
  await tenantRepo.create(Tenant.create("tenant-1", "Tenant 1", "tenant-1"));
  await userRepo.create(User.create("user-1", email, passwordHash, null));
  await membershipRepo.create(Membership.create("mem-1", "tenant-1", "user-1", "role-1"));
};

beforeEach(async () => {
  userRepo = new FakeUserRepository();
  membershipRepo = new FakeMembershipRepository();
  refreshTokenRepo = new FakeRefreshTokenRepository();
  outbox = new MockOutbox();
  audit = new MockAudit();
  passwordHasher = new MockPasswordHasher();
  tenantRepo = new FakeTenantRepository();

  await seedUser();

  useCase = new SignInUseCase(
    userRepo,
    tenantRepo,
    membershipRepo,
    passwordHasher,
    new MockTokenService(),
    refreshTokenRepo,
    outbox,
    audit,
    new FakeIdGenerator("id"),
    new FakeClock(new Date("2023-01-01T00:00:00.000Z"))
  );
});

describe("SignInUseCase", () => {
  it("issues tokens and records side effects", async () => {
    const result = await useCase.execute(buildSignInInput({ tenantId: "tenant-1" }));

    expect(result.accessToken).toContain("access:");
    expect(refreshTokenRepo.tokens).toHaveLength(1);
    expect(outbox.events).toHaveLength(1);
    expect(audit.entries).toHaveLength(1);
  });

  it("fails on wrong password", async () => {
    await expect(useCase.execute(buildSignInInput({ password: "wrong" }))).rejects.toBeInstanceOf(
      UnauthorizedError
    );
    expect(refreshTokenRepo.tokens).toHaveLength(0);
  });

  it.each(["", "user", "a@b", "user name@example.com"])(
    "rejects the malformed email %j",
    async (email) => {
      await expect(useCase.execute(buildSignInInput({ email }))).rejects.toBeInstanceOf(
        ValidationError
      );
    }
  );

  describe("requests that share an idempotency key", () => {
    // Clients may still send this field. It does not affect the result.
    const sharedKey = { idempotencyKey: "shared-key" };
    const signIn = (overrides: Parameters<typeof buildSignInInput>[0] = {}) =>
      useCase.execute({ ...buildSignInInput(overrides), ...sharedKey });

    it("signs in each email to its own account", async () => {
      const otherEmail = Email.create("other@example.com");
      const otherHash = await passwordHasher.hash("other-password");
      await userRepo.create(User.create("user-2", otherEmail, otherHash, null));
      await membershipRepo.create(Membership.create("mem-2", "tenant-1", "user-2", "role-1"));
      await signIn();

      const other = await signIn({ email: "other@example.com", password: "other-password" });

      expect(other).toMatchObject({ userId: "user-2", email: "other@example.com" });
    });

    it.each([
      ["an unknown email", { email: "unknown@example.com" }],
      ["a wrong password", { password: "wrong" }],
      ["an empty password", { password: "" }],
    ])("rejects %s after a successful sign-in", async (_label, changed) => {
      await signIn();

      await expect(signIn(changed)).rejects.toThrow();
      expect(refreshTokenRepo.tokens).toHaveLength(1);
    });

    it("gives a repeated request its own session", async () => {
      const first = await signIn();
      const repeated = await signIn({ email: " USER@example.com " });

      expect(repeated).toMatchObject({ userId: first.userId, tenantId: first.tenantId });
      expect(repeated.refreshToken).not.toBe(first.refreshToken);
      expect(refreshTokenRepo.tokens).toHaveLength(2);
      expect(audit.entries).toHaveLength(2);
    });

    it("gives requests that run at the same time their own sessions", async () => {
      const [first, second] = await Promise.all([signIn(), signIn()]);

      expect(first.userId).toBe(second.userId);
      expect(first.refreshToken).not.toBe(second.refreshToken);
      expect(refreshTokenRepo.tokens).toHaveLength(2);
    });

    it("checks memberships again for a repeated request", async () => {
      await signIn();
      await membershipRepo.delete("mem-1");

      await expect(signIn()).rejects.toBeInstanceOf(ForbiddenError);
    });

    it("checks the tenant status again for a repeated request", async () => {
      await signIn();
      vi.spyOn(tenantRepo.tenants[0], "isActive").mockReturnValue(false);

      await expect(signIn()).rejects.toBeInstanceOf(ForbiddenError);
    });
  });
});
