import { createHash, timingSafeEqual } from "node:crypto";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from "@nestjs/common";
import { type ExtKvPort, EXT_KV_PORT } from "@corely/data";
import { UNIT_OF_WORK, type TransactionContext, type UnitOfWorkPort } from "@corely/kernel";
import {
  CliGrantSchema,
  CliAgentFingerprintSchema,
  cliAgentProof,
  type CliGrant,
  type CliGrantScope,
  type CliGrantInput,
} from "@corely/contracts";
import { z } from "zod";
import { CLOCK_PORT_TOKEN, type ClockPort } from "../../../../shared/ports/clock.port";
import { AuthorizeWorkspaceUseCase } from "../../../workspaces/public";
import { AUDIT_PORT_TOKEN, type AuditPort } from "../ports/audit.port";
import { CLI_GRANT_LOCK, type CliGrantLock } from "../ports/cli-grant-lock.port";
import { SsoRegistrationService } from "./sso-registration.service";
import { SsoSessionService } from "./sso-session.service";
import { SsoService } from "./sso.service";
import { CliAgentOperations } from "./cli-agent-operations";

const recordSchema = CliGrantSchema.extend({ fingerprint: CliAgentFingerprintSchema });
type GrantRecord = z.infer<typeof recordSchema>;
const workspaceDescribe = {
  id: "workspace.describe",
  description: "Read the name and identifier of the authorized workspace.",
  inputSchema: { type: "object", additionalProperties: false, properties: {} },
} as const;

function publicGrant({ fingerprint: _fingerprint, ...grant }: GrantRecord): CliGrant {
  return grant;
}

@Injectable()
export class CliAgentGrantsService {
  constructor(
    private readonly registrations: SsoRegistrationService,
    private readonly browserSignIn: SsoService,
    private readonly sessions: SsoSessionService,
    private readonly workspaces: AuthorizeWorkspaceUseCase,
    @Inject(EXT_KV_PORT) private readonly storage: ExtKvPort,
    @Inject(CLI_GRANT_LOCK) private readonly lock: CliGrantLock,
    @Inject(UNIT_OF_WORK) private readonly uow: UnitOfWorkPort,
    @Inject(AUDIT_PORT_TOKEN) private readonly audit: AuditPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort,
    private readonly operations: CliAgentOperations
  ) {}

  async create(userId: string, input: CliGrantInput) {
    this.assertEnabled();
    if (
      input.operations.some(
        (operation) => operation !== workspaceDescribe.id && !this.operations.get(operation)
      )
    ) {
      throw new BadRequestException("Operation is not available for delegation");
    }
    return this.withLock(input, input.agentId, async (tx) => {
      await this.authorizeManager(input, userId, tx);
      for (const id of new Set(input.operations)) {
        await this.operations.get(id)?.authorize(agentActor(input, userId, input.agentId), tx);
      }
      const key = this.key(input, input.agentId);
      if (await this.storage.get(key, tx)) {
        throw new ConflictException("Prepare a new agent identity before creating another grant");
      }
      const grant: GrantRecord = {
        ...inputScope(input),
        agentId: input.agentId,
        name: input.name,
        fingerprint: input.fingerprint,
        delegatorId: userId,
        operations: [...new Set(input.operations)],
        expiresAt: new Date(
          this.clock.now().getTime() + input.durationMinutes * 60_000
        ).toISOString(),
        revokedAt: null,
      };
      await this.storage.set({ ...key, value: grant }, tx);
      await this.record(grant, userId, "issued", tx);
      return publicGrant(grant);
    });
  }

  async list(userId: string, scope: CliGrantScope) {
    await this.authorizeManager(scope, userId);
    const { key: _key, ...filter } = this.key(scope, "");
    const rows = await this.storage.list(filter);
    return rows.map(({ value }) => publicGrant(recordSchema.parse(value)));
  }

  async revoke(userId: string, scope: CliGrantScope, agentId: string) {
    return this.withLock(scope, agentId, async (tx) => {
      await this.authorizeManager(scope, userId, tx);
      const key = this.key(scope, agentId);
      const entry = await this.storage.get(key, tx);
      if (!entry) {
        throw new NotFoundException("Agent grant not found");
      }
      const grant = recordSchema.parse(entry.value);
      if (!grant.revokedAt) {
        grant.revokedAt = this.clock.now().toISOString();
        await this.storage.set({ ...key, value: grant }, tx);
        await this.record(grant, userId, "revoked", tx);
      }
      return publicGrant(grant);
    });
  }

  async capabilities(scope: CliGrantScope, credential: { agentId: string; secret: string }) {
    return this.withAuthorizedGrant(scope, credential, async (grant, _workspace, tx) => {
      const available = [];
      for (const id of grant.operations) {
        if (id === workspaceDescribe.id) {
          available.push(workspaceDescribe);
          continue;
        }
        const operation = this.operations.get(id);
        if (!operation) {
          continue;
        }
        try {
          await operation.authorize(agentActor(grant, grant.delegatorId, grant.agentId), tx);
          available.push(operation.capability);
        } catch (error) {
          if (!(error instanceof ForbiddenException || error instanceof NotFoundException)) {
            throw error;
          }
        }
      }
      await this.record(grant, grant.delegatorId, "discovered", tx);
      return available;
    });
  }

  async execute(
    scope: CliGrantScope,
    credential: { agentId: string; secret: string },
    operation: string,
    input: unknown
  ) {
    const handler = this.operations.get(operation);
    if (operation !== workspaceDescribe.id && !handler) {
      throw new ForbiddenException("Operation not available to this agent");
    }
    if (!handler && !z.object({}).strict().safeParse(input).success) {
      throw new BadRequestException("Invalid workspace.describe input");
    }
    return this.withAuthorizedGrant(scope, credential, async (grant, workspace, tx) => {
      if (!grant.operations.includes(operation)) {
        throw new ForbiddenException("Operation not granted");
      }
      const actor = agentActor(grant, grant.delegatorId, grant.agentId);
      await handler?.authorize(actor, tx);
      const result = handler
        ? await handler.execute(input, actor, tx)
        : { ...inputScope(grant), name: workspace.name };
      await this.record(grant, grant.delegatorId, "executed", tx, operation);
      return result;
    });
  }

  private async withAuthorizedGrant<T>(
    scope: CliGrantScope,
    credential: { agentId: string; secret: string },
    work: (grant: GrantRecord, workspace: { name: string }, tx: TransactionContext) => Promise<T>
  ) {
    this.assertEnabled();
    return this.withLock(scope, credential.agentId, async (tx) => {
      const value = await this.storage.get(this.key(scope, credential.agentId), tx);
      const parsed = recordSchema.safeParse(value?.value);
      const fingerprint = createHash("sha256")
        .update(cliAgentProof(scope, credential.agentId, credential.secret))
        .digest();
      if (
        !parsed.success ||
        parsed.data.revokedAt ||
        Date.parse(parsed.data.expiresAt) <= this.clock.now().getTime() ||
        parsed.data.tenantId !== scope.tenantId ||
        parsed.data.workspaceId !== scope.workspaceId ||
        parsed.data.agentId !== credential.agentId ||
        !timingSafeEqual(fingerprint, Buffer.from(parsed.data.fingerprint, "hex"))
      ) {
        throw new UnauthorizedException("Agent grant unavailable");
      }
      await this.browserSignIn.requireAccess(parsed.data.delegatorId);
      const workspace = await this.authorizeManager(scope, parsed.data.delegatorId, tx);
      return work(parsed.data, workspace, tx);
    });
  }

  private async authorizeManager(scope: CliGrantScope, userId: string, tx?: TransactionContext) {
    await this.sessions.principal(userId, scope.tenantId);
    return this.workspaces.execute({ ...inputScope(scope), userId, manage: true }, tx);
  }

  private assertEnabled() {
    if (!this.registrations.agentGrantsEnabled) {
      throw new NotFoundException();
    }
  }

  private key(scope: CliGrantScope, key: string) {
    return {
      tenantId: scope.tenantId,
      moduleId: "identity-cli-agent-grants",
      scope: JSON.stringify([this.registrations.environment, scope.workspaceId]),
      key,
    };
  }

  private withLock<T>(
    scope: CliGrantScope,
    agentId: string,
    work: (tx: TransactionContext) => Promise<T>
  ) {
    return this.uow.withinTransaction(async (tx) => {
      await this.lock.acquire(JSON.stringify(this.key(scope, agentId)), tx);
      return work(tx);
    });
  }

  private async record(
    grant: CliGrant,
    userId: string,
    outcome: string,
    tx: TransactionContext,
    operation?: string
  ) {
    await this.audit.write(
      {
        tenantId: grant.tenantId,
        actorUserId: userId,
        action: `identity.cli_agent.${outcome}`,
        targetType: "CliAgentGrant",
        targetId: grant.agentId,
        metadataJson: JSON.stringify({
          agentId: grant.agentId,
          delegatorId: grant.delegatorId,
          workspaceId: grant.workspaceId,
          outcome,
          operation,
        }),
      },
      tx
    );
  }
}

function inputScope({ tenantId, workspaceId }: CliGrantScope) {
  return { tenantId, workspaceId };
}

function agentActor(scope: CliGrantScope, userId: string, agentId: string) {
  const { tenantId, workspaceId } = scope;
  if (!tenantId || !workspaceId) {
    throw new BadRequestException("Agent operations require a tenant and workspace");
  }
  return { tenantId, workspaceId, userId, agentId };
}
