import { createHash } from "node:crypto";
import { Inject, Injectable, Logger, NotFoundException } from "@nestjs/common";
import {
  FINANCE_SUPPORTING_DOCUMENT_UPLOAD_MAX_BYTES,
  type FinanceSupportingDocumentUpload,
} from "@corely/contracts";
import {
  AUDIT_PORT,
  UNIT_OF_WORK,
  ConflictError,
  ValidationError,
  type AuditPort,
  type UnitOfWorkPort,
} from "@corely/kernel";
import { z } from "zod";
import {
  IDEMPOTENCY_STORAGE_PORT_TOKEN,
  type IdempotencyStoragePort,
} from "../../../shared/ports/idempotency-storage.port";
import { stableDigest } from "../../../shared/utils/stable-digest";
import {
  FINANCE_EVIDENCE_DOCUMENTS,
  type FinanceEvidenceDocumentsPort,
  type FinanceEvidenceOwner,
} from "./ports/finance-evidence-documents.port";

const receiptSchema = z.object({ fingerprint: z.string(), documentId: z.string() });
type SupportingOwner = FinanceEvidenceOwner & { kind: "VENDOR_BILL" | "EXPENSE" };

@Injectable()
export class FinanceSupportingDocuments {
  private readonly logger = new Logger(FinanceSupportingDocuments.name);

  constructor(
    @Inject(UNIT_OF_WORK) private readonly unitOfWork: UnitOfWorkPort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(IDEMPOTENCY_STORAGE_PORT_TOKEN) private readonly idempotency: IdempotencyStoragePort,
    @Inject(FINANCE_EVIDENCE_DOCUMENTS) private readonly documents: FinanceEvidenceDocumentsPort
  ) {}

  async attach(owner: SupportingOwner, userId: string, input: FinanceSupportingDocumentUpload) {
    const bytes = Buffer.from(input.base64, "base64");
    if (
      !bytes.length ||
      bytes.length > FINANCE_SUPPORTING_DOCUMENT_UPLOAD_MAX_BYTES ||
      bytes.toString("base64") !== input.base64
    ) {
      throw new ValidationError("Choose a valid supporting file of at most 2 MiB");
    }

    const action = `finance.document.attach:${stableDigest([owner.workspaceId, userId])}`;
    const key = input.idempotencyKey;
    const fingerprint = stableDigest([
      owner.kind,
      owner.id,
      input.fileName,
      input.contentType,
      createHash("sha256").update(bytes).digest("hex"),
    ]);
    const checkReplay = (body: unknown) => {
      const replay = receiptSchema.parse(body);
      if (replay.fingerprint !== fingerprint) {
        throw new ConflictError("This upload key already belongs to a different file or record");
      }
      return replay.documentId;
    };

    const saved = await this.idempotency.get(action, owner.tenantId, key);
    if (saved) {
      return this.file(owner, checkReplay(saved.body));
    }

    const uploadId = stableDigest([action, key]);
    const staged = await this.documents.stage(owner, uploadId, {
      filename: input.fileName,
      contentType: input.contentType,
      bytes,
    });
    let documentId: string;
    try {
      documentId = await this.unitOfWork.withinTransaction(async (tx) => {
        await this.idempotency.lock?.(action, owner.tenantId, key, tx);
        const replay = await this.idempotency.get(action, owner.tenantId, key, tx);
        if (replay) {
          return checkReplay(replay.body);
        }
        const id = await this.documents.register(owner, uploadId, staged, tx);
        if (!(await this.documents.attachExisting(owner, id, tx))) {
          throw new ValidationError("The supporting document could not be linked to this record");
        }
        await this.audit.log(
          {
            tenantId: owner.tenantId,
            userId,
            action: "finance.document.supporting-file-attached",
            entityType: owner.kind,
            entityId: owner.id,
            metadata: { workspaceId: owner.workspaceId, documentId: id },
          },
          tx
        );
        await this.idempotency.store(
          action,
          owner.tenantId,
          key,
          { body: { fingerprint, documentId: id } },
          tx
        );
        return id;
      });
    } finally {
      try {
        await this.documents.discardStaged?.(owner, uploadId, staged);
      } catch {
        this.logger.warn("Could not clean up the staged supporting document");
      }
    }
    return this.file(owner, documentId);
  }

  private async file(owner: SupportingOwner, documentId: string) {
    const file = (await this.documents.list(owner)).find(
      ({ id }) => id === `${documentId}-original`
    );
    if (!file) {
      throw new NotFoundException("Supporting document not found");
    }
    return file;
  }
}
