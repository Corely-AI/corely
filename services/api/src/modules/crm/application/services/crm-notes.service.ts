import { Inject, Injectable } from "@nestjs/common";
import { createHash } from "node:crypto";
import {
  CrmNoteAttachmentSchema,
  type CrmNoteDetail,
  type PinCrmNote,
  type UploadCrmNoteAttachment,
} from "@corely/contracts";
import {
  AUDIT_PORT,
  OUTBOX_PORT,
  TRANSACTIONAL_IDEMPOTENCY_PORT,
  ForbiddenError,
  NotFoundError,
  ValidationError,
  type AuditPort,
  type OutboxPort,
  type TransactionalIdempotencyPort,
  type UseCaseContext,
  type TransactionContext,
} from "@corely/kernel";
import { CRM_NOTE_DOCUMENTS, type CrmNoteDocumentsPort } from "../../../documents/public";
import { ACTIVITY_REPO_PORT, type ActivityRepoPort } from "../ports/activity-repository.port";
import type { ActivityEntity } from "../../domain/activity.entity";
import { CrmRecordLinksService } from "./crm-record-links.service";
import { toActivityDto } from "../mappers/activity-dto.mapper";

export type CrmRecordAccess = { deals: boolean; parties: boolean };
@Injectable()
export class CrmNotesService {
  constructor(
    @Inject(ACTIVITY_REPO_PORT) private readonly activities: ActivityRepoPort,
    @Inject(CRM_NOTE_DOCUMENTS) private readonly documents: CrmNoteDocumentsPort,
    private readonly links: CrmRecordLinksService,
    @Inject(TRANSACTIONAL_IDEMPOTENCY_PORT) private readonly commands: TransactionalIdempotencyPort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(OUTBOX_PORT) private readonly outbox: OutboxPort
  ) {}
  async assertActivityAccess(
    id: string,
    access: CrmRecordAccess,
    ctx: UseCaseContext,
    tx?: TransactionContext
  ) {
    if (!ctx.tenantId || !ctx.userId) {
      throw new ForbiddenError("Authenticated tenant scope required");
    }
    const activity = await this.activities.findById(ctx.tenantId, id, tx);
    if (!activity) {
      throw new NotFoundError("Activity not found");
    }
    await this.authorize(activity, access, tx);
    return activity;
  }
  async getNote(
    id: string,
    access: CrmRecordAccess,
    ctx: UseCaseContext,
    tx?: TransactionContext
  ): Promise<CrmNoteDetail> {
    const note = await this.assertActivityAccess(id, access, ctx, tx);
    if (note.type !== "NOTE") {throw new NotFoundError("Note not found");}
    const attachments = (Array.isArray(note.metadata?.attachments) ? note.metadata.attachments : [])
      .flatMap((raw) => {
        const parsed = CrmNoteAttachmentSchema.safeParse(raw);
        return parsed.success ? [parsed.data] : [];
      })
      .slice(0, 10);
    return {
      id: note.id,
      subject: note.subject,
      body: note.body,
      partyId: note.partyId,
      dealId: note.dealId,
      leadId: note.leadId,
      createdAt: note.createdAt.toISOString(),
      updatedAt: note.updatedAt.toISOString(),
      createdByUserId: note.createdByUserId,
      pinned: note.metadata?.crmPinned === true,
      attachments,
    };
  }
  private async authorize(
    activity: ActivityEntity,
    access: CrmRecordAccess,
    tx?: TransactionContext
  ) {
    if ((activity.dealId || activity.leadId) && !access.deals) {
      throw new ForbiddenError("Linked sales records require crm.deals.read");
    }
    if (activity.partyId && !access.parties) {
      throw new ForbiddenError("Linked identities require party.customers.read");
    }
    await this.links.assertValid(
      activity.tenantId,
      {
        dealId: activity.dealId ?? undefined,
        leadId: activity.leadId ?? undefined,
        partyId: activity.partyId ?? undefined,
      },
      tx
    );
  }
  async pinned(
    entityType: "party" | "deal" | "lead",
    entityId: string,
    cursor: string | undefined,
    access: CrmRecordAccess,
    ctx: UseCaseContext
  ) {
    if (!ctx.tenantId || !ctx.userId) {
      throw new ForbiddenError("Authenticated tenant scope required");
    }
    const filter =
      entityType === "party"
        ? { partyId: entityId }
        : entityType === "deal"
          ? { dealId: entityId }
          : { leadId: entityId };
    if ((entityType === "party" && !access.parties) || (entityType !== "party" && !access.deals)) {
      throw new ForbiddenError("Record read access required");
    }
    await this.links.assertValid(ctx.tenantId, filter);
    const result = await this.activities.list(
      ctx.tenantId,
      {
        ...filter,
        partyIds:
          entityType === "party" ? await this.links.groupIds(ctx.tenantId, entityId) : undefined,
        type: "NOTE",
        pinned: true,
      },
      20,
      cursor
    );
    // Each explicit link must also remain visible to the current actor.
    const items = [];
    for (const activity of result.items) {
      if ((activity.dealId || activity.leadId) && !access.deals) {
        continue;
      }
      if (activity.partyId && !access.parties) {
        continue;
      }
      items.push(toActivityDto(activity));
    }
    return { items, nextCursor: result.nextCursor };
  }
  async pin(id: string, input: PinCrmNote, access: CrmRecordAccess, ctx: UseCaseContext) {
    return this.mutate(id, input, access, ctx, "pin");
  }
  async upload(
    id: string,
    input: UploadCrmNoteAttachment,
    access: CrmRecordAccess,
    ctx: UseCaseContext
  ) {
    if (!ctx.workspaceId) {
      throw new ValidationError("Select an active workspace");
    }
    const bytes = Buffer.from(input.base64, "base64");
    if (
      bytes.length === 0 ||
      bytes.length > 5 * 1024 * 1024 ||
      bytes.toString("base64") !== input.base64
    ) {
      throw new ValidationError("Use a nonempty file of at most 5 MB");
    }
    const valid =
      input.contentType === "application/pdf"
        ? bytes.subarray(0, 5).toString() === "%PDF-"
        : input.contentType === "image/png"
          ? bytes.subarray(0, 8).toString("hex") === "89504e470d0a1a0a"
          : input.contentType === "image/jpeg"
            ? bytes.subarray(0, 3).toString("hex") === "ffd8ff"
            : !bytes.includes(0);
    if (!valid) {
      throw new ValidationError("The file does not match the selected type");
    }
    return this.mutate(id, input, access, ctx, "attach");
  }
  async remove(
    id: string,
    documentId: string,
    idempotencyKey: string,
    access: CrmRecordAccess,
    ctx: UseCaseContext
  ) {
    return this.mutate(id, { documentId, idempotencyKey }, access, ctx, "detach");
  }
  private async mutate(
    id: string,
    input: PinCrmNote | UploadCrmNoteAttachment | { documentId: string; idempotencyKey: string },
    access: CrmRecordAccess,
    ctx: UseCaseContext,
    action: "pin" | "attach" | "detach"
  ) {
    // Revalidate access before a replay can return document metadata.
    await this.assertActivityAccess(id, access, ctx);
    return this.commands.runTransactional(
      JSON.stringify(["crm.note", ctx.tenantId, ctx.userId, input.idempotencyKey]),
      async (tx) => {
        await this.activities.lock(ctx.tenantId, id, tx);
        const activity = await this.activities.findById(ctx.tenantId, id, tx);
        if (!activity) {
          throw new NotFoundError("Note not found");
        }
        await this.authorize(activity, access, tx);
        if (activity.type !== "NOTE") {
          throw new ValidationError("Choose a note");
        }
        let documentId: string | undefined;
        if ("pinned" in input) {
          activity.metadata = { ...activity.metadata, crmPinned: input.pinned };
        } else if ("base64" in input) {
          if (!ctx.workspaceId) {
            throw new ValidationError("Select an active workspace");
          }
          if ((activity.attachments?.length ?? 0) >= 10) {
            throw new ValidationError("A note supports at most ten attachments");
          }
          const attachment = await this.documents.upload(
            {
              tenantId: ctx.tenantId,
              workspaceId: ctx.workspaceId,
              activityId: id,
            },
            {
              fileName: input.fileName,
              contentType: input.contentType,
              bytes: Buffer.from(input.base64, "base64"),
            },
            tx
          );
          activity.attachments = [...(activity.attachments ?? []), attachment];
          documentId = attachment.id;
        } else if ("documentId" in input) {
          const attachment = (activity.attachments ?? []).flatMap((raw) => {
            const parsed = CrmNoteAttachmentSchema.safeParse(raw);
            return parsed.success && parsed.data.id === input.documentId ? [parsed.data] : [];
          })[0];
          if (
            !attachment ||
            !(await this.documents.archive(
              {
                tenantId: ctx.tenantId,
                workspaceId: attachment.metadata.workspaceId,
                activityId: id,
              },
              input.documentId,
              tx
            ))
          ) {
            throw new NotFoundError("Attachment not found");
          }
          documentId = attachment.id;
          activity.attachments = (activity.attachments ?? []).filter(
            (raw) => raw.id !== input.documentId
          );
        }
        activity.updatedAt = new Date();
        await this.activities.update(ctx.tenantId, activity, tx);
        const eventType =
          action === "pin"
            ? "crm.note.pin-changed"
            : action === "attach"
              ? "crm.note.attachment-added"
              : "crm.note.attachment-removed";
        const metadata = {
          activityId: id,
          pinned: activity.metadata?.crmPinned === true,
          ...(documentId ? { documentId } : {}),
        };
        await this.audit.log(
          {
            tenantId: ctx.tenantId,
            userId: ctx.userId ?? "system",
            action: eventType,
            entityType: "crm.activity",
            entityId: id,
            metadata,
          },
          tx
        );
        await this.outbox.enqueue({ tenantId: ctx.tenantId, eventType, payload: metadata }, tx);
        return toActivityDto(activity);
      },
      createHash("sha256").update(JSON.stringify({ id, action, input })).digest("hex")
    );
  }
  async download(id: string, documentId: string, access: CrmRecordAccess, ctx: UseCaseContext) {
    const activity = await this.assertActivityAccess(id, access, ctx);
    const attachment = (activity.attachments ?? []).flatMap((raw) => {
      const parsed = CrmNoteAttachmentSchema.safeParse(raw);
      return parsed.success && parsed.data.id === documentId ? [parsed.data] : [];
    })[0];
    if (activity.type !== "NOTE" || !attachment) {
      throw new NotFoundError("Attachment not found");
    }
    const bytes = await this.documents.download(
      {
        tenantId: ctx.tenantId,
        workspaceId: attachment.metadata.workspaceId,
        activityId: id,
      },
      documentId
    );
    if (!bytes) {
      throw new NotFoundError("Attachment not found");
    }
    return { bytes, attachment };
  }
}
