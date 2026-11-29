import { randomUUID } from "node:crypto";
import { EnvService } from "@corely/config";
import {
  financeMcpReviewPath,
  FinanceMcpDraftProposalSchema,
  FinanceMcpSavedDraftSchema,
  type FinanceMcpApproval,
  type FinanceMcpDomainName,
  type FinanceMcpDraftOperation,
  type FinanceMcpToolDiscovery,
} from "@corely/contracts";
import { EXT_KV_PORT, type ExtKvPort } from "@corely/data";
import {
  AUDIT_PORT,
  CLOCK_PORT_TOKEN,
  UNIT_OF_WORK,
  ForbiddenError,
  type AuditPort,
  type ClockPort,
  type TransactionContext,
  type UnitOfWorkPort,
} from "@corely/kernel";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  GoneException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { zodToJsonSchema } from "zod-to-json-schema";
import { RemoteMcpIdentity } from "../../identity/public";
import { financeBackofficeLink, financeBackofficeOrigin } from "./backoffice-mcp-links";
import {
  financeMcpApprovalKey,
  financeMcpApprovalRecord,
  type FinanceMcpApprovalRecord,
  type PendingFinanceMcpApproval,
} from "./finance-mcp-approval";
import {
  FINANCE_MCP_DOMAINS,
  FINANCE_MCP_APPROVAL_LOCK,
  type FinanceMcpActor,
  type FinanceMcpCaller,
  type FinanceMcpCommand,
  type FinanceMcpDomain,
  type FinanceMcpLock,
  type FinanceMcpMode,
} from "./finance-mcp-domain";

const lifetimeMs = 5 * 60_000;

@Injectable()
export class FinanceMcpService {
  constructor(
    @Inject(FINANCE_MCP_DOMAINS) private readonly domains: readonly FinanceMcpDomain[],
    @Inject(EnvService) private readonly env: EnvService,
    @Inject(RemoteMcpIdentity)
    private readonly identity: Pick<RemoteMcpIdentity, "enabled" | "assertActiveGrant">,
    @Inject(EXT_KV_PORT) private readonly storage: Pick<ExtKvPort, "get" | "set">,
    @Inject(UNIT_OF_WORK) private readonly uow: UnitOfWorkPort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort,
    @Inject(FINANCE_MCP_APPROVAL_LOCK) private readonly lock: FinanceMcpLock
  ) {}

  async discover(
    actor: FinanceMcpActor,
    caller: FinanceMcpCaller,
    domainName?: FinanceMcpDomainName
  ): Promise<FinanceMcpToolDiscovery> {
    const entries = await Promise.all(
      this.domains
        .filter((domain) => !domainName || domain.name === domainName)
        .map(async (domain) => {
          const [read, write] = await Promise.all([
            this.canUse(domain, "read", actor, caller),
            this.canUse(domain, "write", actor, caller),
          ]);
          return domain.tools.filter((tool) => (tool.operation ? write : read));
        })
    );
    const tools = entries.flat();
    return {
      tools: tools.map(({ name }) => name),
      descriptors: tools.map(({ name, description, schema, operation }) => ({
        name,
        description,
        inputSchema: zodToJsonSchema(schema, { $refStrategy: "none" }),
        readOnly: !operation,
      })),
    };
  }

  async call(name: string, input: unknown, actor: FinanceMcpActor, caller: FinanceMcpCaller) {
    const domain = this.domains.find((entry) => entry.tools.some((tool) => tool.name === name));
    const tool = domain?.tools.find((tool) => tool.name === name);
    if (!domain || !tool) {
      throw new NotFoundException("MCP tool unavailable");
    }
    const mode = tool.operation ? "write" : "read";
    if (!this.available(domain, mode, caller)) {
      throw new ForbiddenException("MCP tool unavailable");
    }
    await domain.authorize(mode, actor);
    const parsed = tool.schema.safeParse(input);
    if (!parsed.success || !isInput(parsed.data)) {
      throw new BadRequestException("Invalid MCP tool input");
    }
    if (!tool.operation) {
      return domain.lookup(parsed.data, actor);
    }
    return this.propose(domain, { operation: tool.operation, input: parsed.data }, actor, caller);
  }

  async view(id: string, actor: FinanceMcpActor): Promise<FinanceMcpApproval> {
    const record = await this.get(id, actor);
    const domain = this.domainFor(record.operation);
    await domain.authorize("write", actor);
    return this.toView(record, domain);
  }

  async cancel(id: string, actor: FinanceMcpActor): Promise<FinanceMcpApproval> {
    return this.withApproval(id, actor, async (record, domain, tx) => {
      if (record.state === "confirmed") {
        throw new ConflictException("Draft was already saved");
      }
      const next = {
        id,
        operation: record.operation,
        expiresAt: record.expiresAt,
        state: "cancelled" as const,
      };
      await this.storage.set({ ...financeMcpApprovalKey(actor, id), value: next }, tx);
      return this.toView(next, domain);
    });
  }

  async confirm(id: string, actor: FinanceMcpActor): Promise<FinanceMcpApproval> {
    return this.withApproval(id, actor, async (record, domain, tx) => {
      if (record.state === "confirmed") {
        return this.toView(record, domain);
      }
      if (record.state === "cancelled") {
        throw new ConflictException("Draft proposal was cancelled");
      }
      if (this.expired(record, domain)) {
        throw new GoneException("Draft proposal expired or was disabled");
      }
      if (record.grantId) {
        await this.identity.assertActiveGrant(actor, record.grantId, domain.scopes.write, tx);
      }
      const result = FinanceMcpSavedDraftSchema.parse(
        await domain.apply(
          { operation: record.operation, input: record.input },
          actor,
          tx,
          record.precondition
        )
      );
      const next = {
        id,
        operation: record.operation,
        expiresAt: record.expiresAt,
        state: "confirmed" as const,
        result,
      };
      await this.audit.log(
        {
          tenantId: actor.tenantId,
          userId: actor.userId,
          action: `mcp.finance.${record.operation}`,
          entityType: domain.name,
          entityId: result.id,
          metadata: {
            workspaceId: actor.workspaceId,
            transport: record.grantId ? "remote" : "browser",
          },
        },
        tx
      );
      await this.storage.set({ ...financeMcpApprovalKey(actor, id), value: next }, tx);
      return this.toView(next, domain);
    });
  }

  private async propose(
    domain: FinanceMcpDomain,
    command: FinanceMcpCommand,
    actor: FinanceMcpActor,
    caller: FinanceMcpCaller
  ) {
    const epoch = this.epoch(domain);
    if (!epoch) {
      throw new ForbiddenException("MCP draft approval unavailable");
    }
    const { preview, precondition } = await domain.prepare(command, actor);
    const id = randomUUID();
    const expiresAt = new Date(this.clock.now().getTime() + lifetimeMs).toISOString();
    const reviewUrl = financeBackofficeLink(this.env, `${financeMcpReviewPath}/${id}`);
    reviewUrl.searchParams.set("workspaceId", actor.workspaceId);
    const value: FinanceMcpApprovalRecord = {
      id,
      operation: command.operation,
      state: "pending",
      expiresAt,
      epoch,
      input: command.input,
      preview: preview ?? command.input,
      ...(precondition ? { precondition } : {}),
      ...(caller.transport === "remote" ? { grantId: caller.grantId } : {}),
    };
    await this.storage.set({ ...financeMcpApprovalKey(actor, id), value });
    return FinanceMcpDraftProposalSchema.parse({ id, expiresAt, reviewUrl: reviewUrl.href });
  }

  private async canUse(
    domain: FinanceMcpDomain,
    mode: FinanceMcpMode,
    actor: FinanceMcpActor,
    caller: FinanceMcpCaller
  ) {
    if (!this.available(domain, mode, caller)) {
      return false;
    }
    try {
      await domain.authorize(mode, actor);
      return true;
    } catch (error) {
      if (error instanceof ForbiddenException || error instanceof ForbiddenError) {
        return false;
      }
      throw error;
    }
  }

  private available(domain: FinanceMcpDomain, mode: FinanceMcpMode, caller: FinanceMcpCaller) {
    return (
      this.transportEnabled(caller.transport) &&
      Boolean(financeBackofficeOrigin(this.env)) &&
      this.env.getValue(domain.flags[mode]) === true &&
      (mode === "read" || Boolean(this.epoch(domain))) &&
      (caller.transport === "browser" || caller.scopes.includes(domain.scopes[mode]))
    );
  }

  private transportEnabled(transport: FinanceMcpCaller["transport"]) {
    return transport === "browser"
      ? this.env.getValue("BACKOFFICE_WEBMCP_ENABLED")
      : this.env.getValue("CORELY_REMOTE_MCP_TRANSPORT_ENABLED") && this.identity.enabled();
  }

  private epoch(domain: FinanceMcpDomain) {
    const value = this.env.getValue(domain.epoch);
    return typeof value === "string" ? value : undefined;
  }

  private expired(record: PendingFinanceMcpApproval, domain: FinanceMcpDomain) {
    return (
      Date.parse(record.expiresAt) <= this.clock.now().getTime() ||
      !this.transportEnabled(record.grantId ? "remote" : "browser") ||
      this.env.getValue(domain.flags.write) !== true ||
      this.epoch(domain) !== record.epoch
    );
  }

  private domainFor(operation: FinanceMcpDraftOperation) {
    const domain = this.domains.find(({ tools }) =>
      tools.some((tool) => tool.operation === operation)
    );
    if (!domain) {
      throw new NotFoundException("Draft proposal unavailable");
    }
    return domain;
  }

  private async get(id: string, actor: FinanceMcpActor, tx?: TransactionContext) {
    const entry = await this.storage.get(financeMcpApprovalKey(actor, id), tx);
    const parsed = financeMcpApprovalRecord.safeParse(entry?.value);
    if (!parsed.success || parsed.data.id !== id) {
      throw new NotFoundException("Draft proposal unavailable");
    }
    return parsed.data;
  }

  private async withApproval<T>(
    id: string,
    actor: FinanceMcpActor,
    run: (
      record: FinanceMcpApprovalRecord,
      domain: FinanceMcpDomain,
      tx: TransactionContext
    ) => Promise<T>
  ) {
    return this.uow.withinTransaction(async (tx) => {
      await this.lock.acquire(JSON.stringify(financeMcpApprovalKey(actor, id)), tx);
      const record = await this.get(id, actor, tx);
      const domain = this.domainFor(record.operation);
      await domain.authorize("write", actor, tx);
      return run(record, domain, tx);
    });
  }

  private toView(record: FinanceMcpApprovalRecord, domain: FinanceMcpDomain): FinanceMcpApproval {
    const state =
      record.state === "pending" && this.expired(record, domain) ? "expired" : record.state;
    return {
      id: record.id,
      operation: record.operation,
      expiresAt: record.expiresAt,
      state,
      preview: record.state === "pending" && state === "pending" ? record.preview : {},
      ...(record.state === "confirmed" ? { result: record.result } : {}),
    };
  }
}

function isInput(input: unknown): input is Record<string, unknown> {
  return typeof input === "object" && input !== null && !Array.isArray(input);
}
