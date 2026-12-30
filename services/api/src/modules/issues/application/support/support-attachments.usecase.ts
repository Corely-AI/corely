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
  AddSupportAttachmentSchema,
  SupportAttachmentCleanupEvent,
  SupportAttachmentCleanupPayloadSchema,
  SUPPORT_TICKET_MAX_ATTACHMENTS,
  SUPPORT_TICKET_MAX_ATTACHMENT_BYTES,
  type SupportAttachmentMediaType,
  type SupportTicketDetail,
} from "@corely/contracts";
import { SUPPORT_TICKET_DOCUMENT_PREFIX } from "@corely/domain";
import {
  AUDIT_PORT,
  OUTBOX_PORT,
  UNIT_OF_WORK,
  type AuditPort,
  type OutboxPort,
  type UnitOfWorkPort,
  type UseCaseContext,
} from "@corely/kernel";
import { CLOCK_PORT_TOKEN, type ClockPort } from "@/shared/ports/clock.port";
import type { SupportTicket } from "../../domain/support-ticket.rules";
import {
  ISSUE_ATTACHMENT_REPOSITORY_PORT,
  type IssueAttachmentRepositoryPort,
} from "../ports/issue-attachment-repository.port";
import { SUPPORT_FILES, type SupportFilesPort } from "../ports/support-files.port";
import {
  SUPPORT_TICKET_REPOSITORY,
  type SupportTicketRepositoryPort,
} from "../ports/support-ticket-repository.port";
import { SupportAccessService, type SupportAuthorization } from "./support-access.service";
import { canAttach, supportId } from "./support-projection";
import { SupportTicketsUseCase } from "./support-tickets.usecase";

const SIGNATURES: Record<SupportAttachmentMediaType, Buffer> = {
  "image/png": Buffer.from("89504e470d0a1a0a", "hex"),
  "image/jpeg": Buffer.from("ffd8ff", "hex"),
};

const beginsWith = (bytes: Buffer, signature: Buffer) =>
  bytes.subarray(0, signature.length).equals(signature);

const CLEANUP_DELAY_MS = 60 * 60 * 1000;

/**
 * Images of a ticket. Files are private to the ticket: the requester uploads them, and a
 * short-lived link is issued only to someone who may currently read that ticket.
 */
@Injectable()
export class SupportAttachmentsUseCase {
  constructor(
    private readonly access: SupportAccessService,
    private readonly tickets: SupportTicketsUseCase,
    @Inject(SUPPORT_TICKET_REPOSITORY) private readonly repo: SupportTicketRepositoryPort,
    @Inject(ISSUE_ATTACHMENT_REPOSITORY_PORT)
    private readonly attachments: IssueAttachmentRepositoryPort,
    @Inject(SUPPORT_FILES) private readonly files: SupportFilesPort,
    @Inject(UNIT_OF_WORK) private readonly uow: UnitOfWorkPort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort,
    @Inject(OUTBOX_PORT) private readonly outbox: OutboxPort
  ) {}

  async add(ticketId: string, raw: unknown, ctx: UseCaseContext): Promise<SupportTicketDetail> {
    const parsed = AddSupportAttachmentSchema.safeParse(raw);
    const bytes = parsed.success ? Buffer.from(parsed.data.base64, "base64") : Buffer.alloc(0);
    if (
      !parsed.success ||
      bytes.length > SUPPORT_TICKET_MAX_ATTACHMENT_BYTES ||
      !beginsWith(bytes, SIGNATURES[parsed.data.mediaType])
    ) {
      throw new BadRequestException("Select a PNG or JPEG image of up to 5 MB");
    }
    const { name, mediaType, idempotencyKey } = parsed.data;
    const auth = await this.access.authorize(ctx);
    const id = supportId([ticketId, "attachment", idempotencyKey]);
    const { ticket } = await this.tickets.visible(auth, ticketId);
    if (await this.mustStore(auth, ticket, id)) {
      const owner = { ...auth.scope, id: ticketId };
      const attemptId = randomUUID();
      const expiresAt = new Date(this.clock.now().getTime() + CLEANUP_DELAY_MS);
      // Schedule cleanup before storage so a crash after the upload still leaves a cleanup job.
      await this.outbox.enqueue({
        tenantId: owner.tenantId,
        eventType: SupportAttachmentCleanupEvent,
        payload: { ticketId, workspaceId: owner.workspaceId, attemptId },
        availableAt: expiresAt,
      });
      // Object storage is not transactional: the private object is written first and only
      // becomes reachable when the rows below commit.
      const staged = await this.files.stage(
        owner,
        {
          filename: name,
          contentType: mediaType,
          bytes,
        },
        attemptId
      );
      await this.uow.withinTransaction(async (tx) => {
        const current = await this.access.authorize(ctx, tx);
        const locked = await this.repo.findForUpdate(current.scope, ticketId, tx);
        if (!locked) {
          throw new NotFoundException("Ticket not found");
        }
        if (!(await this.mustStore(current, locked, id, tx))) {
          return;
        }
        if (this.clock.now() >= expiresAt) {
          throw new ConflictException("The attachment upload expired. Try again.");
        }
        const documentId = `${SUPPORT_TICKET_DOCUMENT_PREFIX}${ticketId}-${id.slice(0, 32)}`;
        await this.files.register(owner, staged, tx, documentId);
        await this.attachments.createMany(
          [
            {
              id,
              tenantId: current.scope.tenantId,
              issueId: ticketId,
              commentId: null,
              documentId,
              kind: "IMAGE",
              mimeType: mediaType,
              sizeBytes: bytes.length,
              createdAt: this.clock.now(),
              createdByUserId: current.userId,
            },
          ],
          tx
        );
        await this.audit.log(
          {
            tenantId: current.scope.tenantId,
            userId: current.userId,
            action: "helpdesk.ticket.attachment-added",
            entityType: "SupportTicket",
            entityId: ticketId,
            metadata: { workspaceId: current.scope.workspaceId, attachmentId: id },
          },
          tx
        );
      });
    }
    return this.tickets.detail(ticketId, ctx);
  }

  async cleanup(tenantId: string, raw: unknown): Promise<void> {
    const { workspaceId, ticketId, attemptId, kind } =
      SupportAttachmentCleanupPayloadSchema.parse(raw);
    const scope = { tenantId, workspaceId, kind };
    await this.uow.withinTransaction(async (tx) => {
      // Serialize the file reference check with final registration for the same ticket.
      await this.repo.findForUpdate(scope, ticketId, tx);
      await this.files.discardUnregisteredAttempt({ ...scope, id: ticketId }, attemptId);
    });
  }

  async download(
    ticketId: string,
    attachmentId: string,
    ctx: UseCaseContext
  ): Promise<{ url: string }> {
    const auth = await this.access.authorize(ctx);
    await this.tickets.visible(auth, ticketId);
    const attachment = (await this.attachments.listByIssue(auth.scope.tenantId, ticketId)).find(
      (item) => item.id === attachmentId
    );
    const url = attachment
      ? await this.files.downloadUrl({ ...auth.scope, id: ticketId }, attachment.documentId)
      : null;
    if (!url) {
      throw new NotFoundException("Attachment not found");
    }
    return { url };
  }

  /** False when this exact upload is already stored; throws when it is not allowed. */
  private async mustStore(
    auth: SupportAuthorization,
    ticket: SupportTicket,
    id: string,
    tx?: Parameters<IssueAttachmentRepositoryPort["listByIssue"]>[2]
  ) {
    if (ticket.requesterUserId !== auth.userId || !auth.canSubmit) {
      throw new ForbiddenException("Only the requester can add images");
    }
    const stored = await this.attachments.listByIssue(auth.scope.tenantId, ticket.id, tx);
    if (stored.some((item) => item.id === id)) {
      return false;
    }
    if (!canAttach(ticket, auth)) {
      throw new ConflictException({
        message: "Reopen the ticket before adding images",
        code: "Helpdesk:TICKET_CLOSED",
      });
    }
    if (stored.length >= SUPPORT_TICKET_MAX_ATTACHMENTS) {
      throw new BadRequestException(`A ticket can have ${SUPPORT_TICKET_MAX_ATTACHMENTS} images`);
    }
    return true;
  }
}
