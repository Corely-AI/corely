import { Inject, Injectable, Logger } from "@nestjs/common";
import {
  AUDIT_PORT,
  UNIT_OF_WORK,
  type AuditPort,
  type UnitOfWorkPort,
  ValidationError,
} from "@corely/kernel";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { stableDigest } from "../../../shared/utils/stable-digest";
import {
  FINANCE_EVIDENCE_DOCUMENTS,
  type FinanceEvidenceDocumentsPort,
  type FinanceEvidenceOwner,
} from "./ports/finance-evidence-documents.port";

export type RecordedPaymentFacts = {
  sourceReference: string;
  amountMinor: number;
  currency: string;
  scale: number;
  paidOn: string;
  reference: string | null;
  reversed: boolean;
};

@Injectable()
export class FinancePaymentPdf {
  private readonly logger = new Logger(FinancePaymentPdf.name);

  constructor(
    @Inject(UNIT_OF_WORK) private readonly unitOfWork: UnitOfWorkPort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(FINANCE_EVIDENCE_DOCUMENTS) private readonly documents: FinanceEvidenceDocumentsPort
  ) {}

  /** The payment owner authorizes the operation and supplies the saved facts. */
  async generate(owner: FinanceEvidenceOwner, facts: RecordedPaymentFacts, userId: string) {
    const uploadId = stableDigest([owner, facts, "recorded-payment-v1"]);
    const staged = await this.documents.stage(owner, uploadId, {
      filename: `payment-${facts.paidOn}.pdf`,
      contentType: "application/pdf",
      bytes: await this.pdf(owner, facts),
    });
    let documentId: string;
    try {
      documentId = await this.unitOfWork.withinTransaction(async (tx) => {
        const id = await this.documents.register(owner, uploadId, staged, tx, { generated: true });
        if (!(await this.documents.attachExisting(owner, id, tx))) {
          throw new ValidationError("The payment PDF could not be linked in this workspace");
        }
        await this.audit.log(
          {
            tenantId: owner.tenantId,
            userId,
            action: "finance.document.payment-pdf-requested",
            entityType: owner.kind,
            entityId: owner.id,
            metadata: { workspaceId: owner.workspaceId, documentId: id },
          },
          tx
        );
        return id;
      });
    } finally {
      try {
        await this.documents.discardStaged?.(owner, uploadId, staged);
      } catch {
        this.logger.warn("Could not clean up the staged payment PDF");
      }
    }
    const file = (await this.documents.list(owner)).find(
      ({ id }) => id === `${documentId}-original`
    );
    return file ? this.documents.downloadUrl(owner, file.id) : null;
  }

  private async pdf(owner: FinanceEvidenceOwner, facts: RecordedPaymentFacts) {
    const document = await PDFDocument.create();
    const recordedDate = new Date(`${facts.paidOn}T00:00:00.000Z`);
    document.setCreationDate(recordedDate);
    document.setModificationDate(recordedDate);
    document.setTitle("Recorded payment");
    document.setSubject(facts.reference ?? owner.id);
    const page = document.addPage();
    const font = await document.embedFont(StandardFonts.Helvetica);
    const bold = await document.embedFont(StandardFonts.HelveticaBold);
    const supported = new Set(font.getCharacterSet());
    const printable = (text: string) =>
      Array.from(text, (character) => {
        const codePoint = character.codePointAt(0) ?? 0;
        return supported.has(codePoint) ? character : `U+${codePoint.toString(16).toUpperCase()}`;
      }).join("");
    const start = page.getHeight() - 70;
    page.drawText("Recorded payment", { x: 48, y: start, size: 23, font: bold });
    const label = owner.kind === "CLAIM_REIMBURSEMENT" ? "Expense claim" : "Supplier invoice";
    const lines = [
      `${label}: ${facts.sourceReference}`,
      `Payment record: ${owner.id}`,
      `Payment date: ${facts.paidOn}`,
      `Amount: ${facts.currency} ${(facts.amountMinor / 10 ** facts.scale).toFixed(facts.scale)}`,
      `Transaction reference: ${facts.reference ?? "Unavailable"}`,
      `Status in Corely: ${facts.reversed ? "Reversed" : "Recorded"}`,
    ];
    let y = start - 38;
    for (const line of lines) {
      const text = printable(line);
      for (let index = 0; index < text.length; index += 84) {
        page.drawText(text.slice(index, index + 84), { x: 48, y, size: 11, font });
        y -= 18;
      }
    }
    return Buffer.from(await document.save());
  }
}
