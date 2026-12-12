import { ConflictException, Inject, Injectable } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import {
  SyncTimeSourceSchema,
  TimeSyncResultSchema,
  type TimeEvent,
  type TimeRecord,
  type TimeStaffLink,
  type TimeSyncError,
  type TimeSyncResult,
} from "@corely/contracts";
import {
  AUDIT_PORT,
  CLOCK_PORT_TOKEN,
  OUTBOX_PORT,
  type AuditPort,
  type ClockPort,
  type OutboxPort,
  type UseCaseContext,
} from "@corely/kernel";
import { importUserEntries, recordIdFor, type SourceEntry } from "../domain/source-import";
import { defaultSyncWindow, monthWindow } from "../domain/time-zone";
import { TIME_PERMISSIONS as P, TimeAccessService } from "./time-access.service";
import { TimePeriodStateService, type PeriodChange } from "./time-period-state.service";
import {
  TIME_REPOSITORY,
  type TimeRepositoryPort,
  type TimeScope,
} from "./ports/time-repository.port";
import {
  TIME_SOURCE_CONNECTION,
  type TimeSourceConnectionPort,
} from "./ports/time-source-connection.port";
import {
  CLOCKIFY_CLIENT,
  ClockifyRequestError,
  type ClockifyClientPort,
} from "./ports/clockify-client.port";

/** A crashed sync releases its lease after this long. */
export const SYNC_LEASE_MS = 10 * 60 * 1000;

interface Fetched {
  link: TimeStaffLink;
  entries: SourceEntry[];
  unsupported: number;
  unsupportedIds: string[];
  complete: boolean;
}

/**
 * "Sync now": read linked staff members' Clockify entries for a bounded window, then apply
 * them in one transaction. Provider calls happen outside the database transaction; a
 * workspace lease allows one sync at a time, so a slower stale read can never mark newer
 * entries as removed. Imports are keyed by (tenant, workspace, provider, entry id).
 */
@Injectable()
export class TimeSyncUseCase {
  constructor(
    private readonly access: TimeAccessService,
    @Inject(TIME_REPOSITORY) private readonly repo: TimeRepositoryPort,
    @Inject(TIME_SOURCE_CONNECTION) private readonly connections: TimeSourceConnectionPort,
    @Inject(CLOCKIFY_CLIENT) private readonly clockify: ClockifyClientPort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(OUTBOX_PORT) private readonly outbox: OutboxPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort,
    private readonly periods: TimePeriodStateService
  ) {}

  async sync(body: unknown, key: string | undefined, ctx: UseCaseContext): Promise<TimeSyncResult> {
    const initial = await this.access.authorize(ctx, [P.sourcesManage]);
    const input = SyncTimeSourceSchema.parse(body ?? {});
    const { commandKey, fingerprint } = this.access.commandIdentity(
      "sync",
      input,
      key,
      initial.userId
    );
    const scope = initial.scope;
    const started = await this.repo.transaction(scope, async (tx) => {
      await this.access.authorize(ctx, [P.sourcesManage], tx);
      const replay = await this.repo.replay(scope, commandKey, tx);
      if (replay) {
        if (replay.fingerprint !== fingerprint) {
          throw new ConflictException("Idempotency key already used");
        }
        return { replayed: TimeSyncResultSchema.parse(replay.result) };
      }
      const state = await this.repo.sourceState(scope, tx);
      const now = this.clock.now();
      if (state.lease && now.getTime() - Date.parse(state.lease.startedAt) < SYNC_LEASE_MS) {
        throw new ConflictException("A sync is already running for this workspace");
      }
      const syncId = randomUUID();
      await this.repo.saveSourceState(
        scope,
        { ...state, lease: { syncId, startedAt: now.toISOString() } },
        tx
      );
      return { syncId };
    });
    if ("replayed" in started) {
      return started.replayed;
    }
    try {
      const timeZone = await this.access.timeZone(scope);
      const nowMs = this.clock.now().getTime();
      const window = input.month
        ? monthWindow(input.month, input.month, timeZone)
        : defaultSyncWindow(nowMs, timeZone);
      const read = await this.read(scope, window);
      return await this.apply(ctx, scope, started.syncId, window, read, {
        commandKey,
        fingerprint,
      });
    } catch (error) {
      await this.releaseLease(scope, started.syncId);
      throw error;
    }
  }

  private async read(scope: TimeScope, window: { from: string; to: string }) {
    const fetched: Fetched[] = [];
    const result = await this.connections.getWithKey(scope.tenantId, scope.workspaceId);
    const connection = result?.connection;
    if (!connection || connection.status !== "active") {
      const failure: TimeSyncError = connection?.status === "invalid" ? "auth" : "not_configured";
      return { fetched, failure, generation: connection?.generation ?? null };
    }
    const apiKey = result?.apiKey;
    if (!apiKey || !connection.clockifyWorkspaceId) {
      return { fetched, failure: "not_configured" as const, generation: connection.generation };
    }
    const credentials = {
      apiKey,
      clockifyWorkspaceId: connection.clockifyWorkspaceId,
      region: connection.region,
    };
    let failure: TimeSyncError | null = null;
    for (const link of (await this.repo.links(scope)).sort((a, b) =>
      a.staffId.localeCompare(b.staffId)
    )) {
      try {
        const page = await this.clockify.listEntries(credentials, link.providerUserId, window);
        fetched.push({
          link,
          entries: page.entries,
          unsupported: page.unsupported,
          unsupportedIds: page.unsupportedIds,
          complete: page.complete,
        });
      } catch (error) {
        if (!(error instanceof ClockifyRequestError)) {
          throw error;
        }
        failure = error.kind;
        if (error.kind === "auth") {
          // A revoked key stops syncing; already imported records are kept unchanged.
          fetched.length = 0;
        }
        break;
      }
    }
    return { fetched, failure, generation: connection.generation };
  }

  private async apply(
    ctx: UseCaseContext,
    scope: TimeScope,
    syncId: string,
    window: { from: string; to: string },
    { fetched, failure, generation }: Awaited<ReturnType<TimeSyncUseCase["read"]>>,
    identity: { commandKey: string; fingerprint: string }
  ): Promise<TimeSyncResult> {
    return this.repo.transaction(scope, async (tx) => {
      const auth = await this.access.authorize(ctx, [P.sourcesManage], tx);
      const state = await this.repo.sourceState(scope, tx);
      if (state.lease?.syncId !== syncId) {
        throw new ConflictException("This sync was superseded; start a new sync");
      }
      const now = this.clock.now().toISOString();
      const links = await this.repo.links(scope, tx);
      const connection = await this.connections.get(scope.tenantId, scope.workspaceId, tx);
      if ((connection?.generation ?? null) !== generation) {
        throw new ConflictException("The Clockify connection changed; start a new sync");
      }
      if (failure === "auth" && connection?.status === "active") {
        await this.connections.markInvalid(scope.tenantId, scope.workspaceId, connection.id, tx);
      }
      const connectionId = connection?.id ?? null;
      const counts = { created: 0, revised: 0, unchanged: 0, removed: 0, restored: 0 };
      let usersRead = 0,
        unsupported = 0,
        incomplete = false;
      const changes: PeriodChange[] = [];
      for (const item of fetched) {
        const current = links.find((link) => link.staffId === item.link.staffId);
        // Skip a user whose link changed while the provider was being read.
        if (
          !current ||
          current.providerUserId !== item.link.providerUserId ||
          connection?.status !== "active"
        ) {
          continue;
        }
        // Bounded: records of this provider user starting in the window, plus fetched entries
        // whose stored start lies outside it (an entry moved into the window).
        const inWindow = (
          await this.repo.recordsForProviderUserBetween(scope, current.providerUserId, window, tx)
        ).filter((record) => record.providerWorkspaceId === connection.clockifyWorkspaceId);
        const loaded = new Set(inWindow.map((record) => record.id));
        const moved = await this.repo.recordsByIds(
          scope,
          [...item.entries.map((entry) => entry.entryId), ...item.unsupportedIds]
            .map(recordIdFor)
            .filter((id) => !loaded.has(id)),
          tx
        );
        if (moved.some((record) => record.providerWorkspaceId !== connection.clockifyWorkspaceId)) {
          throw new ConflictException(
            "A Clockify entry ID matches a record from another workspace"
          );
        }
        const existing = [...inWindow, ...moved];
        const existingById = new Map(existing.map((record) => [record.id, record]));
        const result = importUserEntries(existing, item.entries, {
          workspaceId: scope.workspaceId,
          connectionId: connection.id,
          providerWorkspaceId: connection.clockifyWorkspaceId,
          providerUserId: current.providerUserId,
          staffId: current.staffId,
          seenAt: now,
          windowFrom: window.from,
          windowTo: window.to,
          unsupportedIds: item.unsupportedIds,
          complete: item.complete,
        });
        incomplete ||= !item.complete;
        for (const record of result.changed) {
          const before = existingById.get(record.id);
          if (before && before.staffId !== record.staffId) {
            const corrections = await this.repo.correctionsForStaff(scope, before.staffId, tx);
            if (
              corrections.some((item) => item.recordId === record.id && item.status !== "rejected")
            ) {
              throw new ConflictException(
                "A linked record has corrections and cannot be reassigned"
              );
            }
          }
          await this.repo.saveRecord(scope, record, tx);
          // A relinked entry leaves the previous staff member's month.
          const startOf = (value: TimeRecord) =>
            value.revisions[value.revisions.length - 1].startAt;
          const instants = [startOf(record), ...(before ? [startOf(before)] : [])];
          changes.push({ staffId: record.staffId, recordIds: [record.id], instants });
          if (before && before.staffId !== record.staffId) {
            changes.push({ staffId: before.staffId, recordIds: [record.id], instants });
          }
        }
        for (const field of Object.keys(counts) as Array<keyof typeof counts>) {
          counts[field] += result.counts[field];
        }
        usersRead += 1;
        unsupported += item.unsupported;
      }
      // TIME-03: a provider change reopens approved periods whose content changed.
      await this.periods.reopenChanged(
        scope,
        changes,
        "sourceChanged",
        { userId: auth.userId, correlationId: ctx.correlationId },
        tx
      );
      const status: TimeSyncResult["status"] =
        failure === "auth" || failure === "not_configured" || (failure && usersRead === 0)
          ? "failed"
          : failure || incomplete || usersRead < links.length
            ? "partial"
            : "completed";
      const result: TimeSyncResult = {
        status,
        error: failure,
        windowFrom: window.from,
        windowTo: window.to,
        usersRead,
        usersSkipped: Math.max(0, links.length - usersRead),
        ...counts,
        unsupported,
        finishedAt: now,
      };
      await this.repo.saveSourceState(
        scope,
        {
          lastAttemptAt: now,
          lastSuccessfulSyncAt: status === "completed" ? now : state.lastSuccessfulSyncAt,
          lastError: result.error,
          partial: status === "partial",
          windowFrom: window.from,
          windowTo: window.to,
          lastResult: result,
          lease: null,
        },
        tx
      );
      const event: TimeEvent<"time.records.synced"> = {
        eventType: "time.records.synced",
        payload: {
          workspaceId: scope.workspaceId,
          provider: "clockify",
          connectionId,
          status,
          error: result.error,
          windowFrom: window.from,
          windowTo: window.to,
          usersRead,
          created: counts.created,
          revised: counts.revised,
          removed: counts.removed,
          restored: counts.restored,
        },
      };
      await this.audit.log(
        {
          tenantId: scope.tenantId,
          userId: auth.userId,
          action: "time.sync.finished",
          entityType: "TimeSource",
          entityId: connectionId ?? "clockify",
          metadata: event.payload,
        },
        tx
      );
      if (changes.length > 0) {
        await this.outbox.enqueue(
          { ...event, tenantId: scope.tenantId, correlationId: ctx.correlationId },
          tx
        );
      }
      await this.repo.saveReplay(
        scope,
        identity.commandKey,
        { fingerprint: identity.fingerprint, result },
        tx
      );
      return result;
    });
  }

  private async releaseLease(scope: TimeScope, syncId: string) {
    await this.repo
      .transaction(scope, async (tx) => {
        const state = await this.repo.sourceState(scope, tx);
        if (state.lease?.syncId === syncId) {
          await this.repo.saveSourceState(scope, { ...state, lease: null }, tx);
        }
      })
      .catch(() => undefined);
  }
}
