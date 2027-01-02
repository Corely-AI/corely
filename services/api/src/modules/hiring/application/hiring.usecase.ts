import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { createHash, randomUUID } from "node:crypto";
import {
  HiringCommandSchema,
  hiringStages,
  type HiringCommand,
  type HiringRegister,
  type HiringCandidate,
  type HiringOpening,
} from "@corely/contracts";
import {
  AUDIT_PORT,
  OUTBOX_PORT,
  type AuditPort,
  type OutboxPort,
  type TransactionContext,
  type UseCaseContext,
} from "@corely/kernel";
import { CandidateDocuments } from "../../documents/public";
import { GetWorkspacePermissionsUseCase } from "../../identity/public";
import { TenantEntitlementService } from "../../platform/public";
import { ActiveWorkspaceQuery } from "../../workspaces/public";
import { isDuplicate, visibleRegister } from "../domain/register";
import { HiringStore, type HiringScope, type RegisterData } from "./hiring-store";

type Access = HiringScope & {
  userId: string;
  canManage: boolean;
  members: HiringRegister["members"];
};
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
function current<T extends HiringOpening | HiringCandidate>(
  record: T | undefined,
  version: number
) {
  if (!record) {
    throw new NotFoundException();
  }
  if (record.version !== version) {
    throw new ConflictException({
      code: "Hiring:STALE_VERSION",
      message: "Reload this record before making changes",
    });
  }
  return record;
}

type Upload = { id: string; expiresAt: number };
function uploadTarget(
  input: Extract<HiringCommand, { type?: "uploadDocument" }>,
  { openings, candidates }: RegisterData
) {
  const candidate = current(
    candidates.find((c) => c.id === input.id),
    input.version
  );
  if (!openings.some((o) => o.id === candidate.openingId && o.status === "open")) {
    throw new ConflictException({ code: "Hiring:OPENING_CLOSED", message: "Opening closed" });
  }
  if (candidate.decision) {
    throw new ConflictException({
      code: "Hiring:ALREADY_DECIDED",
      message: "Decision already recorded",
    });
  }
  if (candidate.documents.length >= 30) {
    throw new ConflictException({
      code: "Hiring:DOCUMENT_LIMIT",
      message: "Document limit reached",
    });
  }
  return candidate;
}

@Injectable()
export class HiringUseCase {
  constructor(
    private readonly store: HiringStore,
    private readonly permissions: GetWorkspacePermissionsUseCase,
    private readonly apps: TenantEntitlementService,
    private readonly workspaces: ActiveWorkspaceQuery,
    private readonly files: CandidateDocuments,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(OUTBOX_PORT) private readonly outbox: OutboxPort
  ) {}

  private authorized<T>(
    ctx: UseCaseContext,
    write: boolean,
    run: (access: Access, tx: TransactionContext) => Promise<T>
  ) {
    const { tenantId, workspaceId, userId } = ctx;
    if (!tenantId || !workspaceId || !userId) {
      throw new ForbiddenException();
    }
    return this.store.transaction({ tenantId, workspaceId }, async (tx) => {
      const { permissions } = await this.permissions.execute(ctx, tx);
      const canManage =
        !permissions.denied.includes("hiring.manage") &&
        (permissions.allowAll || permissions.allowed.includes("hiring.manage"));
      if ((write && !canManage) || !(await this.apps.isAppEnabled(tenantId, "hiring", tx))) {
        throw new ForbiddenException();
      }
      const members = await this.workspaces.memberNames(tenantId, workspaceId, tx);
      if (!members.some((m) => m.id === userId)) {
        throw new ForbiddenException();
      }
      return run({ tenantId, workspaceId, userId, canManage, members }, tx);
    });
  }

  private async view(access: Access, tx: TransactionContext): Promise<HiringRegister> {
    const { userId, canManage, members } = access;
    const { openings, candidates } = await this.store.load(access, tx);
    const visible = visibleRegister(openings, candidates, userId, canManage);
    if (!canManage && !visible.openings.length) {
      throw new ForbiddenException();
    }
    return {
      ...visible,
      canManage,
      members: canManage
        ? members
        : members.filter(
            (m) =>
              visible.openings.some((o) => o.ownerId === m.id || o.managerId === m.id) ||
              visible.candidates.some((c) =>
                c.interviews.some((i) => i.interviewerIds.includes(m.id))
              )
          ),
    };
  }

  list(ctx: UseCaseContext) {
    return this.authorized(ctx, false, (access, tx) => this.view(access, tx));
  }

  async download(ctx: UseCaseContext, id: string, documentId: string) {
    const { filename, scope } = await this.authorized(ctx, false, async (access, tx) => {
      const view = await this.view(access, tx);
      const file = view.candidates
        .find((c) => c.id === id)
        ?.documents.find((d) => d.id === documentId);
      if (!file) {
        throw new NotFoundException();
      }
      await this.audit.log(
        {
          tenantId: access.tenantId,
          userId: access.userId,
          entityType: "HiringCandidate",
          entityId: id,
          action: "hiring.document.read",
          metadata: { workspaceId: access.workspaceId, documentId },
        },
        tx
      );
      return { filename: file.filename, scope: access };
    });
    return { filename, bytes: await this.files.read(scope, id, documentId) };
  }

  async execute(ctx: UseCaseContext, key: string | undefined, body: unknown) {
    if (!key || !/^[\w-]{1,160}$/.test(key)) {
      throw new BadRequestException("Idempotency-Key required");
    }
    const parsed = HiringCommandSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException("Invalid hiring command");
    }
    const input = parsed.data;
    const receiptKey = hash([ctx.userId, key]);
    const fingerprint = hash(input);
    const replay = async (access: Access, tx: TransactionContext) => {
      const receipt = await this.store.replay(access, receiptKey, tx);
      if (receipt) {
        if (receipt.fingerprint !== fingerprint) {
          throw new ConflictException("Idempotency key already used");
        }
        return { id: receipt.id };
      }
      return null;
    };
    const commit = (upload?: Upload) =>
      this.authorized(ctx, true, async (access, tx) => {
        const previous = await replay(access, tx);
        if (previous) {
          return { ...previous, replayed: true };
        }
        const data = await this.store.load(access, tx);
        const next = await this.apply(input, access, data, tx, upload);
        await this.store.save(access, next, tx);
        const { tenantId, userId, workspaceId } = access;
        const { id, version } = next;
        const action = "hiring." + input.type;
        await this.audit.log(
          {
            tenantId,
            userId,
            action,
            entityType: "openingId" in next ? "HiringCandidate" : "HiringOpening",
            entityId: id,
            metadata: { workspaceId, version },
          },
          tx
        );
        await this.outbox.enqueue(
          {
            tenantId,
            eventType: action,
            payload: { workspaceId, id, version },
            correlationId: ctx.correlationId,
          },
          tx
        );
        await this.store.remember(access, receiptKey, { id, fingerprint }, tx);
        return { id, replayed: false };
      });

    if (input.type === "uploadDocument") {
      const prepared = await this.authorized(ctx, true, async (access, tx) => {
        const previous = await replay(access, tx);
        if (previous) {
          return previous;
        }
        uploadTarget(input, await this.store.load(access, tx));
        const content = Buffer.from(input.base64, "base64");
        if (content.toString("base64") !== input.base64) {
          throw new BadRequestException("Invalid content");
        }
        const scope = { tenantId: access.tenantId, workspaceId: access.workspaceId };
        const upload = { id: this.files.newId(), expiresAt: Date.now() + 3600000 };
        await this.store.stageFile(scope, input.id, upload.id, upload.expiresAt, tx);

        return { scope, upload, content };
      });
      if ("id" in prepared) {
        return prepared;
      }
      const { scope, upload, content } = prepared;
      // No database transaction spans storage I/O. Recheck access, replay and state after put.
      let cleanupRequired = true;
      let writeCompleted = false;
      try {
        await this.files.put(scope, input.id, upload.id, content);
        writeCompleted = true;
        const result = await commit(upload);
        cleanupRequired = result.replayed;
        return { id: result.id };
      } catch (error) {
        // Documents rejects invalid files before sending bytes to storage.
        if (!writeCompleted && error instanceof BadRequestException) {
          await this.store.transaction(scope, (tx) =>
            this.store.clearStagedFile(scope, upload.id, tx)
          );
          cleanupRequired = false;
        }
        throw error;
      } finally {
        if (cleanupRequired) {
          await this.discardUpload(scope, input.id, upload.id, writeCompleted);
        }
      }
    }
    const result = await commit();
    return { id: result.id };
  }

  private async discardUpload(
    scope: HiringScope,
    candidateId: string,
    id: string,
    writeCompleted: boolean
  ) {
    // A lost commit acknowledgement must never delete a referenced document.
    try {
      if (await this.store.transaction(scope, (tx) => this.store.staged(scope, id, tx))) {
        await this.files.remove(scope, candidateId, id);
        // A timed-out PUT can still complete after this delete. Retain its marker for a later sweep.
        if (writeCompleted) {
          await this.store.transaction(scope, (tx) => this.store.clearStagedFile(scope, id, tx));
        }
      }
    } catch {
      // Preserve the marker for cleanup and keep the original command outcome.
    }
  }

  private async apply(
    input: HiringCommand,
    access: Access,
    { openings, candidates }: RegisterData,
    tx: TransactionContext,
    upload?: Upload
  ): Promise<HiringOpening | HiringCandidate> {
    if (input.type === "createOpening" || input.type === "editOpening") {
      const { title, ownerId, managerId } = input;
      if (![ownerId, managerId].every((id) => access.members.some((m) => m.id === id))) {
        throw new BadRequestException("Choose active workspace members");
      }
      if (input.type === "createOpening") {
        return {
          title,
          ownerId,
          managerId,
          id: randomUUID(),
          version: 1,
          status: "open",
          stages: [...hiringStages],
        };
      }
      const previous = current(
        openings.find((o) => o.id === input.id),
        input.version
      );
      if (
        previous.status === "archived" ||
        (previous.status === "closed" && input.status === "open")
      ) {
        throw new ConflictException("Invalid opening transition");
      }
      return {
        title,
        ownerId,
        managerId,
        id: previous.id,
        status: input.status,
        stages: previous.stages,
        version: previous.version + 1,
      };
    }
    if (input.type === "addCandidate") {
      const { openingId, name, email, phone, source, notes } = input;
      const opening = openings.find((o) => o.id === openingId);
      if (!opening) {
        throw new NotFoundException();
      }
      if (opening.status !== "open") {
        throw new ConflictException({ code: "Hiring:OPENING_CLOSED", message: "Opening closed" });
      }
      if (isDuplicate(candidates, input)) {
        throw new ConflictException({
          code: "Hiring:DUPLICATE_CONTACT",
          message: "Contact already registered",
        });
      }
      return {
        openingId,
        name,
        email,
        phone,
        source,
        notes,
        id: randomUUID(),
        version: 1,
        documents: [],
        stage: "applied",
        interviews: [],
        history: [],
        decision: null,
      };
    }
    if (input.type === "uploadDocument") {
      const candidate = uploadTarget(input, { openings, candidates });
      if (
        !upload ||
        Date.now() >= upload.expiresAt ||
        !(await this.store.staged(access, upload.id, tx))
      ) {
        throw new ConflictException("Upload expired");
      }
      await this.store.clearStagedFile(access, upload.id, tx);
      return {
        ...candidate,
        version: candidate.version + 1,
        documents: [...candidate.documents, { id: upload.id, filename: input.filename }],
      };
    }
    const candidate = current(
      candidates.find((c) => c.id === input.id),
      input.version
    );
    const opening = openings.find((o) => o.id === candidate.openingId);
    if (!opening || opening.status !== "open") {
      throw new ConflictException({ code: "Hiring:OPENING_CLOSED", message: "Opening closed" });
    }
    if (candidate.decision) {
      throw new ConflictException({
        code: "Hiring:ALREADY_DECIDED",
        message: "Decision already recorded",
      });
    }
    const actorMember = access.members.find((m) => m.id === access.userId);
    if (!actorMember) {
      throw new ForbiddenException();
    }
    const actor = {
      actorId: access.userId,
      actorName: actorMember.name,
      at: new Date().toISOString(),
    };
    const updated = { ...candidate, version: candidate.version + 1 };
    if (input.type === "move") {
      if (opening.stages[opening.stages.indexOf(candidate.stage) + 1] !== input.stage) {
        throw new ConflictException("Choose the next stage");
      }
      return {
        ...updated,
        stage: input.stage,
        history: [...candidate.history, { ...actor, stage: input.stage }],
      };
    }
    if (input.type === "decide") {
      return { ...updated, decision: { ...actor, outcome: input.outcome } };
    }
    if (input.type === "schedule") {
      const { interviewerIds, location, at } = input;
      if (!Number.isFinite(Date.parse(at)) || Date.parse(at) <= Date.now()) {
        throw new BadRequestException("Choose a future interview time");
      }
      if (!interviewerIds.every((id) => access.members.some((m) => m.id === id))) {
        throw new BadRequestException("Choose active interviewers");
      }
      if (candidate.interviews.length >= 50) {
        throw new ConflictException({
          code: "Hiring:INTERVIEW_LIMIT",
          message: "Interview limit reached",
        });
      }
      return {
        ...updated,
        interviews: [...candidate.interviews, { id: randomUUID(), at, location, interviewerIds }],
      };
    }
    throw new BadRequestException("Invalid hiring command");
  }
}
