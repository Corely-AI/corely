import { Injectable, Inject } from "@nestjs/common";
import { createHash } from "crypto";
import { Email } from "../../domain/value-objects/email.vo";
import { Password } from "../../domain/value-objects/password.vo";
import { User } from "../../domain/entities/user.entity";
import { Tenant } from "../../domain/entities/tenant.entity";
import { Membership } from "../../domain/entities/membership.entity";
import {
  UserCreatedEvent,
  TenantCreatedEvent,
  MembershipCreatedEvent,
} from "../../domain/events/identity.events";
import { TenantRoleSeederService } from "../services/tenant-role-seeder.service";
import {
  type UserRepositoryPort,
  USER_REPOSITORY_TOKEN,
  UserEmailTakenError,
} from "../ports/user-repository.port";
import {
  type TenantRepositoryPort,
  TenantSlugTakenError,
  TENANT_REPOSITORY_TOKEN,
} from "../ports/tenant-repository.port";
import {
  type MembershipRepositoryPort,
  MEMBERSHIP_REPOSITORY_TOKEN,
} from "../ports/membership-repository.port";
import { type PasswordHasherPort, PASSWORD_HASHER_TOKEN } from "../ports/password-hasher.port";
import { type TokenServicePort, TOKEN_SERVICE_TOKEN } from "../ports/token-service.port";
import {
  type OutboxPort,
  OUTBOX_PORT,
  type TransactionContext,
  type UnitOfWorkPort,
  UNIT_OF_WORK,
} from "@corely/kernel";
import {
  SIGNUP_APP_PROVISIONER,
  type SignupAppProvisioner,
} from "../../../platform-entitlements/signup-app-provisioner.port";
import { type AuditPort, AUDIT_PORT_TOKEN } from "../ports/audit.port";
import { type ClockPort, CLOCK_PORT_TOKEN } from "../../../../shared/ports/clock.port";
import {
  type RefreshTokenRepositoryPort,
  REFRESH_TOKEN_REPOSITORY_TOKEN,
} from "../ports/refresh-token-repository.port";
import {
  type IdempotencyStoragePort,
  IDEMPOTENCY_STORAGE_PORT_TOKEN,
} from "../../../../shared/ports/idempotency-storage.port";
import {
  type IdGeneratorPort,
  ID_GENERATOR_TOKEN,
} from "../../../../shared/ports/id-generator.port";
import { type RequestContext } from "../../../../shared/context/request-context";
import { ConflictError, ValidationError } from "../../../../shared/errors/domain-errors";

export interface SignUpInput {
  email: string;
  password: string;
  tenantName: string;
  idempotencyKey: string;
  context: RequestContext;
  userName?: string;
}

export interface SignUpOutput {
  userId: string;
  email: string;
  tenantId: string;
  tenantName: string;
  membershipId: string;
  accessToken: string;
  refreshToken: string;
}

/** The key already belongs to a signup with another email or password. */
export class SignUpKeyReusedError extends ConflictError {
  constructor() {
    super("Idempotency key was used for a different signup", "idempotency_key_reused");
  }
}

const SIGN_UP_ACTION = "identity.sign_up";
const MAX_SIGN_UP_ATTEMPTS = 3;
const MAX_SLUG_LENGTH = 50;

@Injectable()
export class SignUpUseCase {
  constructor(
    @Inject(USER_REPOSITORY_TOKEN) private readonly userRepo: UserRepositoryPort,
    @Inject(TENANT_REPOSITORY_TOKEN) private readonly tenantRepo: TenantRepositoryPort,
    @Inject(MEMBERSHIP_REPOSITORY_TOKEN) private readonly membershipRepo: MembershipRepositoryPort,
    @Inject(PASSWORD_HASHER_TOKEN) private readonly passwordHasher: PasswordHasherPort,
    @Inject(TOKEN_SERVICE_TOKEN) private readonly tokenService: TokenServicePort,
    @Inject(REFRESH_TOKEN_REPOSITORY_TOKEN)
    private readonly refreshTokenRepo: RefreshTokenRepositoryPort,
    @Inject(OUTBOX_PORT) private readonly outbox: OutboxPort,
    @Inject(AUDIT_PORT_TOKEN) private readonly audit: AuditPort,
    @Inject(IDEMPOTENCY_STORAGE_PORT_TOKEN)
    private readonly idempotency: IdempotencyStoragePort &
      Required<Pick<IdempotencyStoragePort, "lock">>,
    @Inject(ID_GENERATOR_TOKEN) private readonly idGenerator: IdGeneratorPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort,
    @Inject(TenantRoleSeederService)
    private readonly roleSeeder: Pick<TenantRoleSeederService, "seed">,
    @Inject(SIGNUP_APP_PROVISIONER) private readonly apps: SignupAppProvisioner,
    @Inject(UNIT_OF_WORK) private readonly uow: UnitOfWorkPort
  ) {}

  async execute(input: SignUpInput): Promise<SignUpOutput> {
    this.validate(input);

    const email = Email.create(input.email);
    const password = Password.create(input.password);

    const saved = await this.findSavedSignUp(input, email);
    if (saved) {
      return saved;
    }

    const passwordHash = await this.passwordHasher.hash(password.getValue());

    for (let attempt = 1; ; attempt += 1) {
      const tenantId = this.idGenerator.newId();
      // A lost race means others want the same slug now. Use an ID suffix so that
      // the losers do not compete again for the next number.
      const slug =
        attempt === 1
          ? await this.resolveUniqueTenantSlug(input.tenantName, tenantId)
          : `${this.baseSlug(input.tenantName, tenantId)}-${tenantId.slice(-8)}`;
      const tenant = Tenant.create(tenantId, input.tenantName, slug);
      const user = User.create(
        this.idGenerator.newId(),
        email,
        passwordHash,
        input.userName || null
      );

      try {
        return await this.createAccount(input, tenant, user);
      } catch (error) {
        if (!(error instanceof TenantSlugTakenError) || attempt >= MAX_SIGN_UP_ATTEMPTS) {
          throw error;
        }
      }
    }
  }

  /** Returns the response saved for this key, but only to a repeat of the same signup. */
  private async findSavedSignUp(
    input: SignUpInput,
    email: Email,
    tx?: TransactionContext
  ): Promise<SignUpOutput | null> {
    const record = await this.idempotency.get(SIGN_UP_ACTION, null, input.idempotencyKey, tx);
    if (!record) {
      return null;
    }
    const saved = record.body as SignUpOutput;
    const user =
      saved.email === email.getValue() ? await this.userRepo.findById(saved.userId, tx) : null;
    if (!user || !(await this.passwordHasher.verify(input.password, user.getPasswordHash()))) {
      throw new SignUpKeyReusedError();
    }
    return saved;
  }

  /** Creates every signup record in one transaction, so a failed attempt leaves nothing behind. */
  private createAccount(input: SignUpInput, tenant: Tenant, user: User): Promise<SignUpOutput> {
    const tenantId = tenant.getId();
    const userId = user.getId();
    const email = user.getEmail().getValue();

    return this.uow.withinTransaction(async (tx) => {
      // Requests with the same key run one at a time. The first saves its response in
      // this transaction, and the others find it here before they create anything.
      await this.idempotency.lock(SIGN_UP_ACTION, null, input.idempotencyKey, tx);
      const saved = await this.findSavedSignUp(input, user.getEmail(), tx);
      if (saved) {
        return saved;
      }
      if (await this.userRepo.findByEmail(email, tx)) {
        throw new UserEmailTakenError();
      }

      await this.tenantRepo.create(tenant, tx);
      await this.userRepo.create(user, tx);

      const { OWNER: ownerRole } = await this.roleSeeder.seed(tenantId, userId, tx);
      const membershipId = this.idGenerator.newId();
      const membership = Membership.create(membershipId, tenantId, userId, ownerRole);
      await this.membershipRepo.create(membership, tx);
      await this.apps.provisionSignupApps(tenantId, userId, tx);

      const accessToken = this.tokenService.generateAccessToken({
        userId,
        email,
        tenantId,
        roleIds: [ownerRole],
      });
      const refreshToken = this.tokenService.generateRefreshToken();
      const { refreshTokenExpiresInMs } = this.tokenService.getExpirationTimes();
      await this.refreshTokenRepo.create(
        {
          id: this.idGenerator.newId(),
          userId,
          tenantId,
          tokenHash: this.hashToken(refreshToken),
          expiresAt: new Date(this.clock.now().getTime() + refreshTokenExpiresInMs),
        },
        tx
      );

      await this.emitOutboxEvents(tenant, user, membership, tx);
      await this.audit.write(
        {
          tenantId,
          actorUserId: userId,
          action: "identity.sign_up",
          targetType: "User",
          targetId: userId,
          context: input.context,
        },
        tx
      );

      const response: SignUpOutput = {
        userId,
        email,
        tenantId,
        tenantName: input.tenantName,
        membershipId,
        accessToken,
        refreshToken,
      };
      await this.idempotency.store(
        SIGN_UP_ACTION,
        null,
        input.idempotencyKey,
        { body: response },
        tx
      );
      return response;
    });
  }

  private validate(input: SignUpInput) {
    if (!input.email || !input.email.includes("@")) {
      throw new ValidationError("Invalid email");
    }
    if (!input.password || input.password.length < 6) {
      throw new ValidationError("Password must be at least 6 characters");
    }
    if (!input.tenantName) {
      throw new ValidationError("Tenant name is required");
    }
  }

  private generateSlug(name: string): string {
    return name
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9\s-]/g, "")
      .replace(/[\s-]+/g, "-")
      .replace(/^-/, "")
      .substring(0, MAX_SLUG_LENGTH)
      .replace(/-$/, "");
  }

  private baseSlug(name: string, tenantId: string): string {
    return this.generateSlug(name) || `tenant-${tenantId.slice(-6)}`;
  }

  private async resolveUniqueTenantSlug(name: string, tenantId: string): Promise<string> {
    const baseSlug = this.baseSlug(name, tenantId);
    let candidate = baseSlug;
    let suffix = 1;

    while (await this.tenantRepo.findBySlug(candidate)) {
      suffix += 1;
      candidate = `${baseSlug}-${suffix}`;
    }

    return candidate;
  }

  private async emitOutboxEvents(
    tenant: Tenant,
    user: User,
    membership: Membership,
    tx: TransactionContext
  ) {
    const tenantId = tenant.getId();
    const events = [
      new UserCreatedEvent(user.getId(), user.getEmail().getValue(), user.getName(), null),
      new TenantCreatedEvent(tenantId, tenant.getName(), tenant.getSlug()),
      new MembershipCreatedEvent(
        membership.getId(),
        tenantId,
        user.getId(),
        membership.getRoleId()
      ),
    ];
    for (const event of events) {
      await this.outbox.enqueue({ tenantId, eventType: event.eventType, payload: event }, tx);
    }
  }

  private hashToken(token: string) {
    return createHash("sha256").update(token).digest("hex");
  }
}
