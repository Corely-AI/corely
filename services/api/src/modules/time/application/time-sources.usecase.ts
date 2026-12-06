import { BadRequestException, ConflictException, Inject, Injectable } from "@nestjs/common";
import { createHash } from "node:crypto";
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
  type TransactionContext,
  type UseCaseContext,
} from "@corely/kernel";
import {
  TIME_PERMISSIONS as P,
  TimeAccessService,
  type TimeAuthorization,
} from "./time-access.service";
import {
  TIME_REPOSITORY,
  type TimeRepositoryPort,
  type TimeScope,
} from "./ports/time-repository.port";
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

/** Digest used only to compare replayed requests; the key itself is never stored. */
const apiKeyDigest = (userId: string, apiKey: string) =>
  createHash("sha256")
    .update(JSON.stringify(["time-clockify-key", userId, apiKey]))
    .digest("hex");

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
    // The fingerprint holds a keyed digest of the API key, never the key itself, so a replay
    // with the same idempotency key but a different API key is rejected instead of ignored.
    const { commandKey, fingerprint } = this.access.commandIdentity(
      "connection",
      { ...input, apiKey: input.apiKey ? apiKeyDigest(initial.userId, input.apiKey) : null },
      key,
      initial.userId
    );
    return this.repo.transaction(initial.scope, async (tx) => {
      const auth = await this.access.authorize(ctx, [P.sourcesManage], tx);
      const { tenantId, workspaceId } = auth.scope;
      const replay = await this.repo.replay(auth.scope, commandKey, tx);
      if (replay) {
        const current = await this.connections.get(tenantId, workspaceId, tx);
        if (replay.fingerprint !== fingerprint || !replayOk(replay.result) || !current) {
          throw new ConflictException("Idempotency key already used");
        }
        return toView(current);
      }
      const existing = await this.connections.get(tenantId, workspaceId, tx);
      if (!input.apiKey && !existing?.hasSecret) {
        throw new BadRequestException("An API key is required for a new connection");
      }
      const saved = await this.connections.save(
        tenantId,
        workspaceId,
        {
          displayName: input.displayName ?? null,
          clockifyWorkspaceId: String(input.clockifyWorkspaceId),
          region: input.region ?? "global",
          ...(input.apiKey ? { apiKey: input.apiKey } : {}),
        },
        tx
      );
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
      if (previous?.providerUserId !== input.providerUserId) {
        const changedUsers = new Set([previous?.providerUserId, input.providerUserId]);
        await this.assertNoCorrectionsOnLinks(auth.scope, changedUsers, tx);
      }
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

  /**
   * Changing or removing a link re-attributes that Clockify user's records on the next sync.
   * Pending or approved corrections on those records belong to the linked staff member, so the
   * link stays fixed while any exist; reject or resolve them first.
   */
  private async assertNoCorrectionsOnLinks(
    scope: TimeScope,
    changedUsers: ReadonlySet<string | null | undefined>,
    tx: TransactionContext
  ) {
    const connection = await this.connections.get(scope.tenantId, scope.workspaceId, tx);
    if (!connection) {
      return;
    }
    const pending = await this.repo.correctionsByStatus(scope, "pending", tx);
    const approved = await this.repo.correctionsByStatus(scope, "approved", tx);
    const recordIds = [...pending, ...approved].flatMap((item) =>
      item.recordId ? [item.recordId] : []
    );
    const records = await this.repo.recordsByIds(scope, recordIds, tx);
    if (
      records.some(
        (record) =>
          record.providerWorkspaceId === connection.clockifyWorkspaceId &&
          changedUsers.has(record.providerUserId)
      )
    ) {
      throw new ConflictException(
        "This staff member has pending or approved corrections on records from the linked Clockify user; the link cannot be changed"
      );
    }
  }

  private async credentials(
    auth: TimeAuthorization
  ): Promise<{ connection: ClockifyConnection; credentials: ClockifyCredentials } | null> {
    const { tenantId, workspaceId } = auth.scope;
    const result = await this.connections.getWithKey(tenantId, workspaceId);
    if (!result) {
      return null;
    }
    const { connection, apiKey } = result;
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
      await this.repo.transaction(auth.scope, async (tx) => {
        const { tenantId, workspaceId } = auth.scope;
        const current = await this.connections.get(tenantId, workspaceId, tx);
        if (current?.status === "active" && current.generation === connection.generation) {
          await this.connections.markInvalid(tenantId, workspaceId, connection.id, tx);
        }
      });
    }
    return error.kind;
  }
}

function toView(connection: ClockifyConnection): TimeSourceConnection {
  const { generation: _generation, ...view } = connection;
  return view;
}
