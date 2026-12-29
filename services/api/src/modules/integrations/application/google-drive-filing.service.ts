import { randomUUID } from "node:crypto";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import {
  DEFAULT_DRIVE_FILING_TEMPLATE,
  DriveFilingRecordSchema,
  type DriveFilingError,
  type DriveFilingPreview,
  type DriveFilingSettings,
  type DriveFilingSource,
  type FileInDriveSchema,
  type SaveDriveDestinationSchema,
} from "@corely/contracts";
import {
  AUDIT_PORT,
  OUTBOX_PORT,
  type AuditPort,
  type OutboxPort,
  type TransactionContext,
} from "@corely/kernel";
import type { z } from "zod";
import { stableDigest } from "../../../shared/utils/stable-digest";
import { GetWorkspacePermissionsUseCase } from "../../identity/public";
import { TenantEntitlementService } from "../../platform/public";
import {
  DriveFilingStore,
  type DriveDestinationRecord,
  type DriveFilingJob,
} from "../infrastructure/prisma/drive-filing-store";
import { DriveFailure, GoogleDriveClient } from "../infrastructure/providers/google-drive-client";
import {
  GoogleDriveConnection,
  type DriveActor,
  type DriveWorkspace,
} from "../infrastructure/oauth/google-drive-connection";
import type { DriveSourceReader, DriveSourceRevision } from "../public/drive-filing-source";

export const DRIVE_FILING_SOURCES = Symbol("drive-filing-sources");
export const DRIVE_FILE_REQUESTED = "integrations.drive.file-requested";
const manageKey = "settings.integrations.manage";
const readKey = "settings.integrations.read";
const sourceAccess = {
  "vendor-bill": { app: "purchasing", keys: ["purchasing.read", "purchasing.write"] },
  expense: { app: "expenses", keys: ["expenses.read", "expenses.write"] },
  "expense-claim": { app: "expenses", keys: ["expenses.claims.bookkeeping"] },
} as const;

export function driveFilename(
  template: string,
  source: DriveFilingSource,
  entry: { date: string; reference: string },
  index: number,
  kind: "original" | "bill-summary",
  extension: string
) {
  const values: Record<string, string> = {
    type: source.kind,
    reference: entry.reference,
    year: entry.date.slice(0, 4),
    month: entry.date.slice(5, 7),
    kind,
    index: String(index),
  };
  const replaced = template.replace(/\{([a-z]+)\}/g, (_, key: string) => {
    if (!Object.hasOwn(values, key)) {
      throw new BadRequestException("The naming template contains an unknown token.");
    }
    return values[key];
  });
  const clean = replaced
    .replace(/[^\p{L}\p{N}._ -]+/gu, "-")
    .trim()
    .replace(/^[. -]+|[. -]+$/g, "");
  if (!clean || /[{}\/\\]/.test(template.replace(/\{[a-z]+\}/g, ""))) {
    throw new BadRequestException("The naming template must produce a safe file name.");
  }
  const suffix = kind === "bill-summary" && !template.includes("{kind}") ? "-bill-summary" : "";
  return `${Array.from(clean).slice(0, 110).join("")}${suffix}.${extension}`;
}

@Injectable()
export class GoogleDriveFilingService {
  constructor(
    private readonly store: DriveFilingStore,
    private readonly authorization: GetWorkspacePermissionsUseCase,
    private readonly entitlements: TenantEntitlementService,
    private readonly connection: GoogleDriveConnection,
    private readonly drive: GoogleDriveClient,
    @Inject(DRIVE_FILING_SOURCES) private readonly sources: readonly DriveSourceReader[],
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(OUTBOX_PORT) private readonly outbox: OutboxPort
  ) {}

  async settings(actor: DriveActor): Promise<DriveFilingSettings> {
    await this.authorize(actor);
    const [state, destination] = await Promise.all([
      this.connection.state(actor),
      this.store.destination(actor),
    ]);
    return {
      ...state,
      destination: destination
        ? {
            revision: destination.revision,
            folder: destination.folder,
            template: destination.template,
            mode: destination.mode,
          }
        : null,
    };
  }

  async folderPreview(
    actor: DriveActor,
    folderId: string,
    template = DEFAULT_DRIVE_FILING_TEMPLATE
  ) {
    await this.authorize(actor, undefined, true);
    const filename = driveFilename(
      template,
      { kind: "vendor-bill", id: "preview" },
      { date: new Date().toISOString().slice(0, 10), reference: "reference" },
      1,
      "original",
      "pdf"
    );
    const { token, identity } = await this.connection.grantFor(actor);
    return { folder: await this.drive.folder(token, folderId), filename, identity };
  }

  async configure(actor: DriveActor, input: z.infer<typeof SaveDriveDestinationSchema>) {
    if (input.mode === "on-approval" && !input.confirmAutomatic) {
      throw new BadRequestException("Confirm that approved originals can be filed automatically.");
    }
    const { folder, identity } = await this.folderPreview(actor, input.folderId, input.template);
    await this.store.transaction(actor, async (tx) => {
      const current = await this.store.destination(actor, tx);
      if ((current?.revision ?? null) !== input.expectedRevision) {
        throw new ConflictException("The Drive destination changed. Reload the settings.");
      }
      const record: DriveDestinationRecord = {
        revision: randomUUID(),
        folder,
        template: input.template,
        mode: input.mode,
        accountId: identity,
        authorizedBy: actor.userId,
        configuredAt: new Date().toISOString(),
      };
      await this.store.saveDestination(actor, record, tx);
      await this.audit.log(
        {
          tenantId: actor.tenantId,
          userId: actor.userId,
          action: "integration.google_drive.destination-changed",
          entityType: "DriveFilingDestination",
          entityId: record.revision,
          metadata: { workspaceId: actor.workspaceId, mode: record.mode },
        },
        tx
      );
    });
    return this.settings(actor);
  }

  async preview(actor: DriveActor, source: DriveFilingSource): Promise<DriveFilingPreview> {
    await this.authorize(actor, source);
    const destination = await this.requireDestination(actor);
    const selected = await this.requireSource(actor, source);
    return this.buildPreview(source, destination, selected);
  }

  async history(actor: DriveActor, source: DriveFilingSource) {
    await this.authorize(actor, source);
    const [selected, rows] = await Promise.all([
      this.readSource(actor, source),
      this.store.history(actor, source),
    ]);
    return rows.map((row) =>
      DriveFilingRecordSchema.parse({
        ...row,
        status: selected?.revision === row.revision ? row.status : "superseded",
      })
    );
  }

  async request(
    actor: DriveActor,
    source: DriveFilingSource,
    selection: z.infer<typeof FileInDriveSchema>
  ) {
    await this.authorize(actor, source);
    const destination = await this.requireDestination(actor);
    const revision = await this.requireSource(actor, source);
    if (
      selection.revision !== revision.revision ||
      selection.destinationRevision !== destination.revision
    ) {
      throw new ConflictException("The source or destination changed. Preview the files again.");
    }
    return this.queue(actor, source, destination, revision, selection.files);
  }

  async automatic(
    scope: DriveWorkspace,
    source: DriveFilingSource,
    occurredAt?: Date,
    approvalVersion?: number
  ) {
    const destination = await this.store.destination(scope);
    if (
      !destination ||
      destination.mode !== "on-approval" ||
      !occurredAt ||
      occurredAt.toISOString() < destination.configuredAt ||
      !(await this.connection.isConnected(scope, destination.accountId))
    ) {
      return;
    }
    const actor = { ...scope, userId: destination.authorizedBy };
    try {
      await this.authorize(actor, source, true);
    } catch (error) {
      if (error instanceof ForbiddenException) {
        return;
      }
      throw error;
    }
    const revision = await this.readSource(actor, source);
    if (
      !revision ||
      (approvalVersion !== undefined && revision.approvalVersion !== approvalVersion)
    ) {
      return;
    }
    const originals = revision.files
      .filter((file) => file.kind === "original")
      .map((file) => file.key);
    if (originals.length) {
      await this.queue(actor, source, destination, revision, originals, "on-approval");
    }
  }

  async retry(actor: DriveActor, source: DriveFilingSource, id: string) {
    await this.authorize(actor, source);
    return this.store.transaction(actor, async (tx) => {
      const job = await this.store.job(actor, source, id, tx);
      if (!job) {
        throw new NotFoundException("Drive filing not found.");
      }
      if (job.status !== "failed") {
        return DriveFilingRecordSchema.parse(job);
      }
      const destination = await this.store.destination(actor, tx);
      if (destination?.revision !== job.destinationRevision) {
        throw new ConflictException("Select the source again for the current Drive destination.");
      }
      if (!(await this.connection.isConnected(actor, job.accountId))) {
        throw new DriveFailure("reconnect");
      }
      const next = {
        ...job,
        actorId: actor.userId,
        trigger: "manual" as const,
        status: "pending" as const,
        error: null,
        updatedAt: new Date().toISOString(),
      };
      await this.store.save(actor, next, tx);
      await this.enqueue(actor, next, tx);
      return DriveFilingRecordSchema.parse(next);
    });
  }

  async verify(actor: DriveActor, source: DriveFilingSource, id: string) {
    await this.authorize(actor, source);
    const job = await this.store.job(actor, source, id);
    if (!job?.remoteId || !job.fileUrl) {
      throw new NotFoundException("Filed Drive document not found.");
    }
    const revision = await this.readSource(actor, source);
    if (revision?.revision !== job.revision) {
      return DriveFilingRecordSchema.parse({ ...job, status: "superseded" });
    }
    try {
      const { token } = await this.connection.grantFor(actor, job.accountId);
      await this.drive.verify(token, { id: job.remoteId, folderId: job.folderId, marker: job.id });
      return this.finish(actor, job, "filed", null, job.fileUrl, true);
    } catch (error) {
      return this.finish(actor, job, "failed", this.reason(error), job.fileUrl, true);
    }
  }

  async deliver(scope: DriveWorkspace, source: DriveFilingSource, id: string) {
    const job = await this.store.job(scope, source, id);
    if (!job || job.status !== "pending") {
      return;
    }
    const actor = { ...scope, userId: job.actorId };
    try {
      await this.authorize(actor, source, job.trigger === "on-approval");
      const destination = await this.store.destination(scope);
      const selected = await this.readSource(actor, source);
      const part = selected?.files.find((file) => file.key === job.partKey);
      if (
        destination?.revision !== job.destinationRevision ||
        selected?.revision !== job.revision ||
        !part
      ) {
        await this.finish(scope, job, "superseded", null, job.fileUrl);
        return;
      }
      const { token } = await this.connection.grantFor(scope, job.accountId);
      const content = await part.read();
      if (!content) {
        throw new DriveFailure("source-unavailable");
      }
      const provisional = job.remoteId ?? (await this.drive.reserveId(token));
      const reserved = await this.store.transaction(scope, async (tx) => {
        const current = await this.store.job(scope, source, id, tx);
        const settings = await this.store.destination(scope, tx);
        if (
          !current ||
          current.status !== "pending" ||
          settings?.revision !== job.destinationRevision
        ) {
          return null;
        }
        const remoteId = current.remoteId ?? provisional;
        await this.store.save(scope, { ...current, remoteId }, tx);
        return remoteId;
      });
      if (!reserved) {
        return;
      }
      if (!(await this.connection.isConnected(scope, job.accountId))) {
        throw new DriveFailure("reconnect");
      }
      await this.drive.put(token, {
        ...content,
        id: reserved,
        folderId: job.folderId,
        name: job.name,
        marker: job.id,
      });
      await this.finish(
        scope,
        job,
        "filed",
        null,
        `https://drive.google.com/open?id=${encodeURIComponent(reserved)}`
      );
    } catch (error) {
      await this.finish(scope, job, "failed", this.reason(error), job.fileUrl);
    }
  }

  private reason(error: unknown): DriveFilingError {
    if (error instanceof DriveFailure) {
      return error.code;
    }
    if (error instanceof ForbiddenException || error instanceof NotFoundException) {
      return "source-unavailable";
    }
    return "provider-unavailable";
  }

  private async finish(
    scope: DriveWorkspace,
    job: DriveFilingJob,
    status: DriveFilingJob["status"],
    error: DriveFilingError | null,
    fileUrl: string | null,
    verify = false
  ) {
    return this.store.transaction(scope, async (tx) => {
      const current = await this.store.job(scope, job.source, job.id, tx);
      if (!current) {
        throw new NotFoundException("Drive filing not found.");
      }
      if (
        !verify &&
        current.status !== "pending" &&
        !(current.status === "failed" && status === "filed")
      ) {
        return DriveFilingRecordSchema.parse(current);
      }
      const next = { ...current, status, error, fileUrl, updatedAt: new Date().toISOString() };
      await this.store.save(scope, next, tx);
      await this.audit.log(
        {
          tenantId: scope.tenantId,
          userId: current.actorId,
          action: `integration.google_drive.${status}`,
          entityType: "DriveFiling",
          entityId: job.id,
          metadata: { workspaceId: scope.workspaceId, source: job.source, error },
        },
        tx
      );
      return DriveFilingRecordSchema.parse(next);
    });
  }

  private async queue(
    actor: DriveActor,
    source: DriveFilingSource,
    destination: DriveDestinationRecord,
    revision: DriveSourceRevision,
    keys: string[],
    trigger: DriveFilingJob["trigger"] = "manual"
  ) {
    const choices = this.buildPreview(source, destination, revision).files;
    const selected = [...new Set(keys)].map((key) => {
      const part = choices.find((file) => file.key === key);
      if (!part) {
        throw new BadRequestException("Choose files shown in the current preview.");
      }
      return part;
    });
    return this.store.transaction(actor, async (tx) => {
      const current = await this.store.destination(actor, tx);
      if (current?.revision !== destination.revision) {
        throw new ConflictException("The Drive destination changed. Preview the files again.");
      }
      const items = [];
      for (const part of selected) {
        const id = stableDigest([
          actor.tenantId,
          actor.workspaceId,
          source,
          revision.revision,
          part.key,
          destination.accountId,
          destination.folder.id,
        ]);
        const found = await this.store.job(actor, source, id, tx);
        if (found) {
          if (found.destinationRevision !== destination.revision && found.status !== "filed") {
            const next = {
              ...found,
              destinationRevision: destination.revision,
              actorId: actor.userId,
              trigger,
              name: found.remoteId ? found.name : part.name,
              status: "pending" as const,
              error: null,
              updatedAt: new Date().toISOString(),
            };
            await this.store.save(actor, next, tx);
            await this.enqueue(actor, next, tx);
            items.push(DriveFilingRecordSchema.parse(next));
          } else {
            items.push(DriveFilingRecordSchema.parse(found));
          }
          continue;
        }
        const now = new Date().toISOString();
        const job: DriveFilingJob = {
          id,
          source,
          kind: part.kind,
          revision: revision.revision,
          name: part.name,
          destinationRevision: destination.revision,
          folderId: destination.folder.id,
          accountId: destination.accountId,
          actorId: actor.userId,
          trigger,
          partKey: part.key,
          status: "pending",
          error: null,
          remoteId: null,
          fileUrl: null,
          createdAt: now,
          updatedAt: now,
        };
        await this.store.save(actor, job, tx);
        await this.enqueue(actor, job, tx);
        items.push(DriveFilingRecordSchema.parse(job));
      }
      return items;
    });
  }

  private enqueue(scope: DriveWorkspace, job: DriveFilingJob, tx: TransactionContext) {
    return this.outbox.enqueue(
      {
        tenantId: scope.tenantId,
        eventType: DRIVE_FILE_REQUESTED,
        payload: { workspaceId: scope.workspaceId, source: job.source, id: job.id },
        dispatch: "outbox-only",
      },
      tx
    );
  }

  private async requireDestination(scope: DriveWorkspace) {
    const destination = await this.store.destination(scope);
    if (!destination) {
      throw new ConflictException("Configure a Drive destination before filing.");
    }
    if (!(await this.connection.isConnected(scope, destination.accountId))) {
      throw new DriveFailure("reconnect");
    }
    return destination;
  }

  private async requireSource(actor: DriveActor, source: DriveFilingSource) {
    const selected = await this.readSource(actor, source);
    if (!selected?.files.length) {
      throw new NotFoundException("No approved files are available for this source.");
    }
    return selected;
  }

  private readSource(actor: DriveActor, source: DriveFilingSource) {
    return (
      this.sources.find((reader) => reader.kind === source.kind)?.approved(actor, source.id) ??
      Promise.resolve(null)
    );
  }

  private buildPreview(
    source: DriveFilingSource,
    destination: DriveDestinationRecord,
    selected: DriveSourceRevision
  ) {
    return {
      source,
      revision: selected.revision,
      destinationRevision: destination.revision,
      folder: destination.folder,
      files: selected.files.map((file, index) => ({
        key: file.key,
        kind: file.kind,
        name: driveFilename(
          destination.template,
          source,
          selected,
          index + 1,
          file.kind,
          file.extension
        ),
      })),
    };
  }

  private async authorize(actor: DriveActor, source?: DriveFilingSource, manage = false) {
    const { permissions } = await this.authorization.execute(actor);
    const can = (key: string) =>
      !permissions.denied?.includes(key) &&
      (permissions.allowAll || permissions.allowed?.includes(key));
    if (manage ? !can(manageKey) : !can(readKey) && !can(manageKey)) {
      throw new ForbiddenException("Drive filing access denied.");
    }
    if (source) {
      const policy = sourceAccess[source.kind];
      const entitlement = await this.entitlements.getTenantEntitlement(actor.tenantId);
      if (
        !policy.keys.every(can) ||
        !entitlement.isAppEnabled(policy.app) ||
        (source.kind === "expense-claim" && !entitlement.isAppEnabled("people"))
      ) {
        throw new ForbiddenException("Source document access denied.");
      }
    }
  }
}
