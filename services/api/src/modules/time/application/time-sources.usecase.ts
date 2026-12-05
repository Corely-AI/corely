import { BadRequestException, ConflictException, Inject, Injectable } from "@nestjs/common";
import {
  SaveClockifyConnectionSchema,
  SetTimeStaffLinkSchema,
  type ClockifyUsersResult,
  type TestTimeSourceResult,
  type TimeSourceConnection,
  type TimeSourceView,
  type TimeStaffLinkResult,
} from "@corely/contracts";
import {
  AUDIT_PORT,
  CLOCK_PORT_TOKEN,
  type AuditPort,
  type ClockPort,
  type UseCaseContext,
} from "@corely/kernel";
import {
  TIME_PERMISSIONS as P,
  TimeAccessService,
  type TimeAuthorization,
} from "./time-access.service";
import { TIME_REPOSITORY, type TimeRepositoryPort } from "./ports/time-repository.port";
import {
  TIME_SOURCE_CONNECTION,
  type ClockifyConnection,
  type TimeSourceConnectionPort,
} from "./ports/time-source-connection.port";
import {
  CLOCKIFY_CLIENT,
  ClockifyRequestError,
  type ClockifyClientPort,
  type ClockifyCredentials,
} from "./ports/clockify-client.port";
import { freshnessOf } from "./time-views";

const replayOk = (value: unknown) => typeof value === "object" && value !== null;

/** Source management: connection, provider users, explicit staff links. */
@Injectable()
export class TimeSourcesUseCase {
  constructor(
    private readonly access: TimeAccessService,
    @Inject(TIME_REPOSITORY) private readonly repo: TimeRepositoryPort,
    @Inject(TIME_SOURCE_CONNECTION) private readonly connections: TimeSourceConnectionPort,
    @Inject(CLOCKIFY_CLIENT) private readonly clockify: ClockifyClientPort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort
  ) {}

  async view(ctx: UseCaseContext): Promise<TimeSourceView> {
    const auth = await this.access.authorize(ctx, [P.sourcesManage]);
    const [connection, state, staff, links] = await Promise.all([
      this.connections.get(auth.scope.tenantId, auth.scope.workspaceId),
      this.repo.sourceState(auth.scope),
      this.access.listStaff(auth.scope),
      this.repo.links(auth.scope),
    ]);
    const byStaff = new Map(links.map((link) => [link.staffId, link]));
    return {
      connection: connection ? toView(connection) : null,
      freshness: freshnessOf(connection, state),
      lastSync: state.lastResult,
      staff: staff
        .filter((member) => !member.archivedAt || byStaff.has(member.id))
        .sort((a, b) => a.displayName.localeCompare(b.displayName) || a.id.localeCompare(b.id))
        .map((member) => ({
          staffId: member.id,
          displayName: member.displayName,
          link: byStaff.get(member.id) ?? null,
        })),
    };
  }

  async saveConnection(
    body: unknown,
    key: string | undefined,
    ctx: UseCaseContext
  ): Promise<TimeSourceConnection> {
    const initial = await this.access.authorize(ctx, [P.sourcesManage]);
    const input = SaveClockifyConnectionSchema.parse(body);
    // The fingerprint records only whether a key was supplied, never the key itself.
    const { commandKey, fingerprint } = this.access.commandIdentity(
      "connection",
      { ...input, apiKey: Boolean(input.apiKey) },
      key,
      initial.userId
    );
    return this.repo.transaction(initial.scope, async (tx) => {
      const auth = await this.access.authorize(ctx, [P.sourcesManage], tx);
      const { tenantId, workspaceId } = auth.scope;
      const replay = await this.repo.replay(auth.scope, commandKey, tx);
      if (replay) {
        const current = await this.connections.get(tenantId, workspaceId);
        if (replay.fingerprint !== fingerprint || !replayOk(replay.result) || !current) {
          throw new ConflictException("Idempotency key already used");
        }
        return toView(current);
      }
      const existing = await this.connections.get(tenantId, workspaceId);
      if (!input.apiKey && !existing?.hasSecret) {
        throw new BadRequestException("An API key is required for a new connection");
      }
      const saved = await this.connections.save(tenantId, workspaceId, {
        displayName: input.displayName ?? null,
        clockifyWorkspaceId: String(input.clockifyWorkspaceId),
        region: input.region ?? "global",
        ...(input.apiKey ? { apiKey: input.apiKey } : {}),
      });
      await this.audit.log(
        {
          tenantId,
          userId: auth.userId,
          action: existing ? "time.source.updated" : "time.source.connected",
          entityType: "IntegrationConnection",
          entityId: saved.id,
          metadata: {
            workspaceId,
            provider: "clockify",
            region: saved.region,
            clockifyWorkspaceId: saved.clockifyWorkspaceId,
            apiKeyChanged: Boolean(input.apiKey),
          },
        },
        tx
      );
      await this.repo.saveReplay(
        auth.scope,
        commandKey,
        { fingerprint, result: { connectionId: saved.id } },
        tx
      );
      return toView(saved);
    });
  }

  async test(ctx: UseCaseContext): Promise<TestTimeSourceResult> {
    const auth = await this.access.authorize(ctx, [P.sourcesManage]);
    const resolved = await this.credentials(auth);
    if (!resolved) {
      return { ok: false, error: "not_configured", userCount: null };
    }
    try {
      const users = await this.clockify.listUsers(resolved.credentials);
      return { ok: true, error: null, userCount: users.length };
    } catch (error) {
      return {
        ok: false,
        error: await this.failure(auth, resolved.connection, error),
        userCount: null,
      };
    }
  }

  async users(ctx: UseCaseContext): Promise<ClockifyUsersResult> {
    const auth = await this.access.authorize(ctx, [P.sourcesManage]);
    const resolved = await this.credentials(auth);
    if (!resolved) {
      return { items: [], error: "not_configured" };
    }
    try {
      const items = await this.clockify.listUsers(resolved.credentials);
      return {
        items: items.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)),
        error: null,
      };
    } catch (error) {
      return { items: [], error: await this.failure(auth, resolved.connection, error) };
    }
  }

  async setLink(
    staffId: string,
    body: unknown,
    key: string | undefined,
    ctx: UseCaseContext
  ): Promise<TimeStaffLinkResult> {
    const initial = await this.access.authorize(ctx, [P.sourcesManage]);
    const input = SetTimeStaffLinkSchema.parse(body);
    const { commandKey, fingerprint } = this.access.commandIdentity(
      "link",
      { staffId, input },
      key,
      initial.userId
    );
    return this.repo.transaction(initial.scope, async (tx) => {
      const auth = await this.access.authorize(ctx, [P.sourcesManage], tx);
      const replay = await this.repo.replay(auth.scope, commandKey, tx);
      const links = await this.repo.links(auth.scope, tx);
      if (replay) {
        if (replay.fingerprint !== fingerprint) {
          throw new ConflictException("Idempotency key already used");
        }
        return { staffId, link: links.find((link) => link.staffId === staffId) ?? null };
      }
      const staff = await this.access.staffMember(auth.scope, staffId, tx);
      const previous = links.find((link) => link.staffId === staffId) ?? null;
      let link = null;
      if (input.providerUserId === null) {
        await this.repo.deleteLink(auth.scope, staffId, tx);
      } else {
        if (staff.archivedAt) {
          throw new ConflictException("Archived staff cannot be linked");
        }
        const taken = links.find(
          (item) => item.providerUserId === input.providerUserId && item.staffId !== staffId
        );
        if (taken) {
          throw new ConflictException(
            "This Clockify user is already linked to another staff member"
          );
        }
        link = {
          staffId,
          provider: "clockify" as const,
          providerUserId: input.providerUserId,
          providerUserName: input.providerUserName,
          linkedAt: this.clock.now().toISOString(),
          linkedBy: auth.userId,
        };
        await this.repo.saveLink(auth.scope, link, tx);
      }
      await this.audit.log(
        {
          tenantId: auth.scope.tenantId,
          userId: auth.userId,
          action: link ? "time.link.set" : "time.link.removed",
          entityType: "StaffProfile",
          entityId: staffId,
          metadata: {
            workspaceId: auth.scope.workspaceId,
            provider: "clockify",
            providerUserId: link?.providerUserId ?? null,
            previousProviderUserId: previous?.providerUserId ?? null,
          },
        },
        tx
      );
      await this.repo.saveReplay(auth.scope, commandKey, { fingerprint, result: { staffId } }, tx);
      return { staffId, link };
    });
  }

  private async credentials(
    auth: TimeAuthorization
  ): Promise<{ connection: ClockifyConnection; credentials: ClockifyCredentials } | null> {
    const { tenantId, workspaceId } = auth.scope;
    const connection = await this.connections.get(tenantId, workspaceId);
    if (!connection || connection.status === "disabled") {
      return null;
    }
    const apiKey = await this.connections.apiKey(tenantId, workspaceId, connection.id);
    if (!apiKey || !connection.clockifyWorkspaceId) {
      return null;
    }
    return {
      connection,
      credentials: {
        apiKey,
        clockifyWorkspaceId: connection.clockifyWorkspaceId,
        region: connection.region,
      },
    };
  }

  private async failure(auth: TimeAuthorization, connection: ClockifyConnection, error: unknown) {
    if (!(error instanceof ClockifyRequestError)) {
      throw error;
    }
    if (error.kind === "auth") {
      await this.connections.markInvalid(
        auth.scope.tenantId,
        auth.scope.workspaceId,
        connection.id
      );
    }
    return error.kind;
  }
}

function toView(connection: ClockifyConnection): TimeSourceConnection {
  return { ...connection };
}
