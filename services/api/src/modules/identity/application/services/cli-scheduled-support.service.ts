import {
  ForbiddenException,
  HttpException,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from "@nestjs/common";
import {
  CliAgentFingerprintSchema,
  CliScheduledSupportActionSchema,
  CliScheduledSupportGrantSchema,
  CliScheduledSupportRunSchema,
  cliScheduledSupportProof,
  type CliGrantScope,
  type CliScheduledSupportAction,
  type CliScheduledSupportCredentialRequest,
  type CliScheduledSupportGrantInput,
} from "@corely/contracts";
import { EXT_KV_PORT, type ExtKvPort, type KvGetInput } from "@corely/data";
import { UNIT_OF_WORK, type TransactionContext, type UnitOfWorkPort } from "@corely/kernel";
import { z } from "zod";
import { CLOCK_PORT_TOKEN, type ClockPort } from "../../../../shared/ports/clock.port";
import { AuthorizeWorkspaceUseCase } from "../../../workspaces/public";
import { AUDIT_PORT_TOKEN, type AuditPort } from "../ports/audit.port";
import { CLI_GRANT_LOCK, type CliGrantLock } from "../ports/cli-grant-lock.port";
import { SSO_CRYPTO, type SsoCryptoPort } from "../ports/sso-crypto.port";
import { CliAgentOperationError, CliAgentOperations } from "./cli-agent-operations";
import { SsoRegistrationService } from "./sso-registration.service";
import { SsoService } from "./sso.service";
import { SsoSessionService } from "./sso-session.service";

const audience = "scheduled-support";
const maxPendingCredentials = 8;
const credentialLifetimeMs = 2 * 60_000;
const dayMs = 86_400_000;
const pendingCredentialSchema = z.object({
  hash: CliAgentFingerprintSchema,
  action: CliScheduledSupportActionSchema,
  runId: CliScheduledSupportRunSchema,
  expiresAt: z.number(),
});
const recordSchema = CliScheduledSupportGrantSchema.extend({
  fingerprint: CliAgentFingerprintSchema,
  generation: z.number().int().positive(),
  pending: z.array(pendingCredentialSchema).max(maxPendingCredentials),
});
type Grant = z.infer<typeof recordSchema>;
type Credential = { agentId: string; secret: string };

function publicGrant({
  fingerprint: _fingerprint,
  generation: _generation,
  pending: _pending,
  ...grant
}: Grant) {
  return grant;
}

@Injectable()
export class CliScheduledSupportService {
  constructor(
    private readonly registrations: SsoRegistrationService,
    private readonly signIn: SsoService,
    private readonly sessions: SsoSessionService,
    private readonly workspaces: AuthorizeWorkspaceUseCase,
    private readonly operations: CliAgentOperations,
    @Inject(EXT_KV_PORT) private readonly storage: ExtKvPort,
    @Inject(CLI_GRANT_LOCK) private readonly lock: CliGrantLock,
    @Inject(UNIT_OF_WORK) private readonly uow: UnitOfWorkPort,
    @Inject(AUDIT_PORT_TOKEN) private readonly audit: AuditPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort,
    @Inject(SSO_CRYPTO) private readonly crypto: SsoCryptoPort
  ) {}

  async create(userId: string, input: CliScheduledSupportGrantInput) {
    this.assertEnabled();
    return this.withLock(input, input.agentId, async (key, tx) => {
      await this.authorizeManager(input, userId, tx);
      if (await this.storage.get(key, tx)) {
        throw new CliAgentOperationError(
          "This agent already has a grant. Renew it or prepare a new identity.",
          409
        );
      }
      const { durationDays, ...registration } = input;
      const grant: Grant = {
        ...registration,
        operations: [...new Set(input.operations)],
        delegatorId: userId,
        expiresAt: new Date(this.clock.now().getTime() + durationDays * dayMs).toISOString(),
        revokedAt: null,
        generation: 1,
        pending: [],
      };
      await this.authorizeOperations(grant, tx);
      await this.storage.set({ ...key, value: grant }, tx);
      await this.record(grant, userId, "created", tx);
      return publicGrant(grant);
    });
  }

  async list(userId: string, scope: CliGrantScope) {
    await this.authorizeManager(scope, userId);
    const { tenantId, moduleId, scope: workspaceScope } = this.key(scope, "");
    return (await this.storage.list({ tenantId, moduleId, scope: workspaceScope })).map(
      ({ value }) => publicGrant(recordSchema.parse(value))
    );
  }

  async renew(userId: string, scope: CliGrantScope, agentId: string, durationDays: number) {
    this.assertEnabled();
    return this.withLock(scope, agentId, async (key, tx) => {
      await this.authorizeManager(scope, userId, tx);
      const grant = await this.managerGrant(key, tx);
      if (grant.delegatorId !== userId) {
        throw new ForbiddenException("Only the delegator can renew this support grant");
      }
      if (!this.isActive(grant)) {
        throw new CliAgentOperationError(
          "Prepare a new identity after a support grant expires or is revoked.",
          409
        );
      }
      await this.authorizeOperations(grant, tx);
      grant.expiresAt = new Date(this.clock.now().getTime() + durationDays * dayMs).toISOString();
      grant.generation++;
      grant.pending = [];
      await this.storage.set({ ...key, value: grant }, tx);
      await this.record(grant, userId, "renewed", tx);
      return publicGrant(grant);
    });
  }

  async revoke(userId: string, scope: CliGrantScope, agentId: string) {
    return this.withLock(scope, agentId, async (key, tx) => {
      await this.authorizeManager(scope, userId, tx);
      const grant = await this.managerGrant(key, tx);
      if (!grant.revokedAt) {
        grant.revokedAt = this.clock.now().toISOString();
        grant.pending = [];
        await this.storage.set({ ...key, value: grant }, tx);
        await this.record(grant, userId, "revoked", tx);
      }
      return publicGrant(grant);
    });
  }

  async issueCredential(request: CliScheduledSupportCredentialRequest, credential: Credential) {
    this.assertEnabled();
    return this.withLock(request, credential.agentId, async (key, tx) => {
      const grant = await this.activeGrant(key, request, tx);
      const fingerprint = this.crypto.hash(
        cliScheduledSupportProof(request, credential.agentId, credential.secret)
      );
      if (!this.crypto.equal(fingerprint, grant.fingerprint)) {
        throw new UnauthorizedException();
      }
      await this.authorizeManager(grant, grant.delegatorId, tx);
      await this.authorizeAction(grant, request.action, tx, request.runId);
      const now = this.clock.now().getTime();
      const grantExpiry = Date.parse(grant.expiresAt);
      if (grantExpiry <= now) {
        throw new UnauthorizedException();
      }
      grant.pending = grant.pending.filter(({ expiresAt }) => expiresAt > now);
      if (grant.pending.length >= maxPendingCredentials) {
        throw new HttpException("Too many unused support credentials", 429);
      }
      const expiresAt = Math.min(now + credentialLifetimeMs, grantExpiry);
      const secret = this.crypto.secret();
      const pending = {
        action: request.action,
        runId: request.runId,
        expiresAt,
        hash: this.crypto.hash(secret),
      };
      grant.pending.push(pending);
      await this.storage.set({ ...key, value: grant }, tx);
      await this.record(grant, grant.delegatorId, "credential_issued", tx, request);
      return { secret, expiresAt: new Date(expiresAt).toISOString() };
    });
  }

  async run(
    request: CliScheduledSupportCredentialRequest,
    credential: Credential,
    input?: unknown
  ) {
    this.assertEnabled();
    // Commit consumption independently so replay fails even after an operation rolls back.
    const claimed = await this.withLock(request, credential.agentId, async (key, tx) => {
      const grant = await this.activeGrant(key, request, tx);
      const hash = this.crypto.hash(credential.secret);
      const index = grant.pending.findIndex((entry) => this.crypto.equal(entry.hash, hash));
      const pending = grant.pending[index];
      if (
        !pending ||
        pending.action !== request.action ||
        pending.runId !== request.runId ||
        pending.expiresAt <= this.clock.now().getTime()
      ) {
        throw new UnauthorizedException();
      }
      grant.pending.splice(index, 1);
      await this.storage.set({ ...key, value: grant }, tx);
      return { grant, expiresAt: pending.expiresAt };
    });

    try {
      return await this.withLock(request, credential.agentId, async (key, tx) => {
        const grant = await this.activeGrant(key, request, tx);
        if (
          claimed.grant.generation !== grant.generation ||
          claimed.expiresAt <= this.clock.now().getTime()
        ) {
          throw new UnauthorizedException();
        }
        await this.authorizeManager(grant, grant.delegatorId, tx);
        const handlers = await this.authorizeAction(grant, request.action, tx, request.runId);
        if (claimed.expiresAt <= this.clock.now().getTime()) {
          throw new UnauthorizedException();
        }
        const result =
          request.action === "capabilities"
            ? handlers.map(({ capability }) => capability)
            : await handlers[0].execute(input, this.actor(grant, request.runId), tx);
        await this.record(grant, grant.delegatorId, "completed", tx, request);
        return result;
      });
    } catch (error) {
      await this.record(claimed.grant, claimed.grant.delegatorId, "failed", undefined, request);
      throw error;
    }
  }

  private async authorizeManager(scope: CliGrantScope, userId: string, tx?: TransactionContext) {
    await this.signIn.requireAccess(userId);
    await this.sessions.principal(userId, scope.tenantId);
    await this.workspaces.execute(
      { tenantId: scope.tenantId, workspaceId: scope.workspaceId, userId, manage: true },
      tx
    );
  }

  private async authorizeOperations(grant: Grant, tx: TransactionContext) {
    for (const id of grant.operations) {
      const handler = this.operations.get(id, audience);
      if (!handler) {
        throw new CliAgentOperationError("A requested support capability is unavailable.", 400);
      }
      await handler.authorize(this.actor(grant), tx);
    }
  }

  private async authorizeAction(
    grant: Grant,
    action: CliScheduledSupportAction,
    tx: TransactionContext,
    runId: string
  ) {
    const actor = this.actor(grant, runId);
    if (action !== "capabilities") {
      const handler = this.operations.get(action, audience);
      if (!grant.operations.includes(action) || !handler) {
        throw new ForbiddenException("Operation unavailable to this support grant");
      }
      await handler.authorize(actor, tx);
      return [handler];
    }
    const available = [];
    for (const id of grant.operations) {
      const handler = this.operations.get(id, audience);
      if (handler) {
        try {
          await handler.authorize(actor, tx);
          available.push(handler);
        } catch (error) {
          if (!(error instanceof ForbiddenException || error instanceof NotFoundException)) {
            throw error;
          }
        }
      }
    }
    if (!available.length) {
      throw new ForbiddenException("No support capabilities currently available");
    }
    return available;
  }

  private actor(grant: Grant, runId?: string) {
    const { tenantId, workspaceId, delegatorId: userId, agentId } = grant;
    return { tenantId, workspaceId, userId, agentId, runId };
  }

  private assertEnabled() {
    if (!this.registrations.scheduledSupportEnabled) {
      throw new CliAgentOperationError("Scheduled support access is disabled.", 404);
    }
  }

  private isActive(grant: Grant) {
    return !grant.revokedAt && Date.parse(grant.expiresAt) > this.clock.now().getTime();
  }

  private async managerGrant(key: KvGetInput, tx: TransactionContext) {
    const entry = await this.storage.get(key, tx);
    if (!entry) {
      throw new CliAgentOperationError("Scheduled support grant not found.", 404);
    }
    return recordSchema.parse(entry.value);
  }

  private async activeGrant(key: KvGetInput, scope: CliGrantScope, tx: TransactionContext) {
    const entry = await this.storage.get(key, tx);
    const parsed = recordSchema.safeParse(entry?.value);
    if (
      !parsed.success ||
      !this.isActive(parsed.data) ||
      parsed.data.tenantId !== scope.tenantId ||
      parsed.data.workspaceId !== scope.workspaceId ||
      parsed.data.agentId !== key.key
    ) {
      throw new UnauthorizedException();
    }
    return parsed.data;
  }

  private key(scope: CliGrantScope, agentId: string): KvGetInput {
    return {
      tenantId: scope.tenantId,
      moduleId: "identity-cli-scheduled-support",
      scope: JSON.stringify([this.registrations.environment, scope.workspaceId]),
      key: agentId,
    };
  }

  private withLock<T>(
    scope: CliGrantScope,
    agentId: string,
    work: (key: KvGetInput, tx: TransactionContext) => Promise<T>
  ) {
    const key = this.key(scope, agentId);
    return this.uow.withinTransaction(async (tx) => {
      await this.lock.acquire(JSON.stringify(key), tx);
      return work(key, tx);
    });
  }

  private record(
    grant: Grant,
    userId: string,
    outcome: string,
    tx?: TransactionContext,
    run?: Pick<CliScheduledSupportCredentialRequest, "runId" | "action">
  ) {
    return this.audit.write(
      {
        tenantId: grant.tenantId,
        actorUserId: userId,
        action: `identity.cli_scheduled_support.${outcome}`,
        targetType: "CliScheduledSupportGrant",
        targetId: grant.agentId,
        metadataJson: JSON.stringify({
          workspaceId: grant.workspaceId,
          delegatorId: grant.delegatorId,
          runId: run?.runId,
          operation: run?.action,
        }),
      },
      tx
    );
  }
}
