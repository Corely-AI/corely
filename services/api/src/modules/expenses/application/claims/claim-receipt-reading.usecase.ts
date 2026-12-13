import {
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { createHash } from "node:crypto";
import { ExpenseClaimReadingFailedCode, type ExpenseClaimReading } from "@corely/contracts";
import { AUDIT_PORT, type AuditPort, type UseCaseContext } from "@corely/kernel";
import {
  EXPENSE_RECEIPT_DOCUMENTS,
  type ExpenseReceiptDocumentsPort,
} from "../../../documents/public";
import { CLOCK_PORT_TOKEN, type ClockPort } from "../../../../shared/ports/clock.port";
import { isEditable } from "../../domain/claims/expense-claim";
import { checkReading } from "../../domain/claims/receipt-reading";
import { EXPENSE_CLAIM_PERMISSIONS } from "../../expenses.permissions";
import { ClaimAccessService } from "./claim-access.service";
import { ExpenseClaimRepository } from "./claim-repository.port";
import { receiptOwner } from "./expense-claims.usecase";
import { ReceiptReaderPort } from "./receipt-reader.port";

const failed = () =>
  new ServiceUnavailableException({
    code: ExpenseClaimReadingFailedCode,
    message: "The receipt could not be read. Enter the details yourself",
  });

/**
 * Suggests claim details from an attached receipt when the employee asks for it. The claim and the
 * original stay unchanged; the employee takes over values through the normal draft update.
 */
@Injectable()
export class ClaimReceiptReadingUseCase {
  private readonly logger = new Logger(ClaimReceiptReadingUseCase.name);

  constructor(
    private readonly repo: ExpenseClaimRepository,
    private readonly access: ClaimAccessService,
    private readonly reader: ReceiptReaderPort,
    @Inject(EXPENSE_RECEIPT_DOCUMENTS)
    private readonly documents: Pick<ExpenseReceiptDocumentsPort, "read">,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort
  ) {}

  async read(id: string, receiptId: string, ctx: UseCaseContext): Promise<ExpenseClaimReading> {
    const auth = await this.access.require(ctx, EXPENSE_CLAIM_PERMISSIONS.submit);
    const { scope, userId } = auth;
    const claim = await this.repo.get(scope, id);
    const receipt =
      claim?.claimantUserId === userId
        ? claim.receipts.find((item) => item.id === receiptId)
        : undefined;
    if (!claim || !receipt) {
      throw new NotFoundException("Receipt not found");
    }
    if (!isEditable(claim.status)) {
      throw new ConflictException("The claim can no longer be changed");
    }
    const { source } = this.reader;
    if (!auth.assistantEnabled || !source) {
      throw failed();
    }
    const now = this.clock.now().toISOString();
    const present = (raw: Parameters<typeof checkReading>[0], readAt: string) => ({
      receiptId,
      readAt,
      ...checkReading(raw, now),
    });

    // One file is sent to the provider once. Asking again returns the stored reading.
    const stored = await this.repo.reading(scope, receiptId);
    if (stored && JSON.stringify(stored.source) === JSON.stringify(source)) {
      return present(stored.raw, stored.readAt);
    }
    const bytes = await this.original(receiptOwner(scope, id, receiptId));
    if (!bytes || createHash("sha256").update(bytes).digest("hex") !== receipt.sha256) {
      throw failed();
    }
    // Recorded before the file leaves Corely, so the disclosure is traceable even if reading fails.
    await this.audit.log({
      tenantId: scope.tenantId,
      userId,
      action: "expenses.claim.receipt-read",
      entityType: "ExpenseClaim",
      entityId: id,
      metadata: { workspaceId: scope.workspaceId, receiptId, ...source },
    });
    try {
      const raw = await this.reader.read({
        bytes,
        mediaType: receipt.mediaType,
        tenantId: scope.tenantId,
        userId,
      });
      await this.repo.saveReading(scope, receiptId, { source, raw, readAt: now });
      return present(raw, now);
    } catch (error) {
      throw this.unreadable("provider", error);
    }
  }

  private async original(owner: ReturnType<typeof receiptOwner>) {
    try {
      return await this.documents.read(owner);
    } catch (error) {
      throw this.unreadable("storage", error);
    }
  }

  /** The error can contain receipt text, so only its type is logged. */
  private unreadable(step: "provider" | "storage", error: unknown) {
    const name = error instanceof Error ? error.name : typeof error;
    this.logger.warn(`Reading a receipt failed (${step}): ${name}`);
    return failed();
  }
}
