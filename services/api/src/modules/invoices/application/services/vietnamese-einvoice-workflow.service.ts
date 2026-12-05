import { Inject, Injectable } from "@nestjs/common";
import { z } from "zod";
import type {
  VietnameseEInvoiceReviewInput,
  VietnameseEInvoiceSettingsInput,
  VietnameseEInvoiceView,
} from "@corely/contracts";
import {
  AUDIT_PORT,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  OUTBOX_PORT,
  UNIT_OF_WORK,
  ValidationError,
  type AuditPort,
  type ClockPort,
  type OutboxPort,
  type TransactionContext,
  type UnitOfWorkPort,
} from "@corely/kernel";
import { CLOCK_PORT_TOKEN } from "../../../../shared/ports/clock.port";
import { VietnameseEInvoiceXmlPort } from "../../../documents/public";
import { PrismaInvoiceRepoAdapter } from "../../infrastructure/adapters/prisma-invoice-repository.adapter";
import type { InvoiceRepoPort } from "../ports/invoice-repository.port";
import {
  VietnameseEInvoiceRecordsPort,
  type VietnameseEInvoiceOwner,
  type VietnameseEInvoiceRecord,
  type VietnameseEInvoiceScope,
} from "../ports/vietnamese-einvoice-records.port";
import { VietnameseEInvoiceSettingsService } from "./vietnamese-einvoice-settings.service";
import {
  assertVietnameseEInvoiceTiming,
  buildVietnameseEInvoicePayload,
  eInvoiceFingerprint,
  isVietnameseEInvoiceIssueDate,
  matchesVietnameseElectronicInvoiceNumber,
  sha256,
} from "./vietnamese-einvoice-payload";

import {
  matchesUnreplacedOriginal,
  rejectedReplacementOriginalId,
} from "./vietnamese-einvoice-replacement";

function hasNotAttempted(record: VietnameseEInvoiceRecord) {
  return record.attemptCount === 0 && !record.transactionId;
}

function canRefreshReview(record: VietnameseEInvoiceRecord, fingerprint: string) {
  return (
    hasNotAttempted(record) &&
    record.fingerprint !== fingerprint &&
    (record.status.status === "REVIEWED" || record.status.status === "SUBMITTED")
  );
}

export const VIETNAMESE_EINVOICE_JOB = "invoice.vn-einvoice.requested";
export const VietnameseEInvoiceJobSchema = z.object({
  workspaceId: z.string().min(1),
  invoiceId: z.string().uuid(),
  action: z.enum(["submit", "reconcile", "retry"]),
});
type JobAction = z.infer<typeof VietnameseEInvoiceJobSchema>["action"];

@Injectable()
export class VietnameseEInvoiceWorkflowService {
  constructor(
    @Inject(PrismaInvoiceRepoAdapter) private readonly invoices: Pick<InvoiceRepoPort, "findById">,
    private readonly records: VietnameseEInvoiceRecordsPort,
    @Inject(VietnameseEInvoiceSettingsService)
    private readonly settings: Pick<
      VietnameseEInvoiceSettingsService,
      "available" | "callbackScope" | "requireEligibleEntity" | "view"
    >,
    private readonly xml: VietnameseEInvoiceXmlPort,
    @Inject(UNIT_OF_WORK) private readonly uow: UnitOfWorkPort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(OUTBOX_PORT) private readonly outbox: OutboxPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort
  ) {}

  async getSettings(scope: VietnameseEInvoiceScope) {
    const entity = await this.settings.requireEligibleEntity(scope);
    const configuration = await this.records.getSettings(scope);
    return this.settings.view(scope, entity.legalEntityId, entity.taxCode, configuration);
  }

  async configure(
    scope: VietnameseEInvoiceScope,
    userId: string,
    input: VietnameseEInvoiceSettingsInput
  ) {
    const entity = await this.settings.requireEligibleEntity(scope);
    if (entity.legalEntityId !== input.legalEntityId) {
      throw new ForbiddenError(
        "Select the authorized legal entity before changing e-invoice settings."
      );
    }
    if (input.enabled && !this.settings.available(scope, entity.taxCode)) {
      throw new ValidationError(
        "Connect the scoped MISA sandbox credentials before enabling submissions."
      );
    }
    return this.uow.withinTransaction(async (tx) => {
      await this.records.lock(scope, tx);
      await this.records.saveSettings(scope, input, tx);
      await this.audit.log(
        {
          tenantId: scope.tenantId,
          userId,
          entityId: entity.legalEntityId,
          entityType: "InvoiceEInvoiceSettings",
          action: "invoice.vn-einvoice.settings-reviewed",
          metadata: {
            workspaceId: scope.workspaceId,
            enabled: input.enabled,
            series: input.series,
          },
        },
        tx
      );
      return this.settings.view(scope, entity.legalEntityId, entity.taxCode, input);
    });
  }

  async getView(
    owner: VietnameseEInvoiceOwner,
    canIssue: boolean,
    canVoid = false
  ): Promise<VietnameseEInvoiceView> {
    const entity = await this.settings.requireEligibleEntity(owner);
    const invoice = await this.requireInvoice(owner, entity.legalEntityId);
    const configuration = await this.records.getSettings(owner);
    const settings = this.settings.view(owner, entity.legalEntityId, entity.taxCode, configuration);
    const record = await this.records.get(owner);
    if (
      invoice.status === "CANCELED" &&
      !record?.attemptCount &&
      record?.status.status !== "ACCEPTED"
    ) {
      throw new NotFoundError("Electronic submission was never started for this invoice.");
    }
    const fingerprint = eInvoiceFingerprint(invoice, configuration);
    if (record && !canRefreshReview(record, fingerprint)) {
      return {
        settings,
        record: record.status,
        review: null,
        canIssue: canIssue && invoice.status !== "CANCELED",
        canResume:
          invoice.status !== "CANCELED" &&
          record.status.status === "SUBMITTED" &&
          hasNotAttempted(record) &&
          isVietnameseEInvoiceIssueDate(record.payload.issueDate, this.clock.now()),
        canRecoverRejectedReplacement:
          canIssue &&
          canVoid &&
          !invoice.releasedRejectedCorrectionAt &&
          Boolean(rejectedReplacementOriginalId(invoice, record)),
        canPrepareReplacement:
          canIssue &&
          canVoid &&
          settings.enabled &&
          settings.providerAvailable &&
          (invoice.status === "ISSUED" || invoice.status === "SENT") &&
          Boolean(invoice.number && invoice.issuedAt) &&
          invoice.payments.length === 0 &&
          invoice.credits.length === 0 &&
          record.legalEntityId === entity.legalEntityId &&
          record.status.status === "ACCEPTED" &&
          Boolean(record.status.xml && record.status.authority?.number) &&
          !record.status.replacedByInvoiceId &&
          !record.status.originalInvoiceId,
      };
    }

    const originalInvoiceId =
      invoice.sourceType === "invoice_correction" ? (invoice.sourceId ?? undefined) : undefined;
    const original = originalInvoiceId
      ? await this.records.get({ ...owner, invoiceId: originalInvoiceId })
      : null;
    let reason: string | undefined;
    try {
      if (!settings.series || !settings.enabled) {
        throw new ValidationError("Enable the verified MISA sandbox settings for this workspace.");
      }
      assertVietnameseEInvoiceTiming(invoice.invoiceDate ?? "", this.clock.now());
      buildVietnameseEInvoicePayload(
        invoice,
        entity.taxCode,
        settings.series,
        {
          paymentMethod: "BANK_TRANSFER",
          replacement: originalInvoiceId
            ? { reason: "Review", agreementReference: "Review" }
            : undefined,
        },
        original
      );
    } catch (error) {
      if (!(error instanceof ValidationError)) {
        throw error;
      }
      reason = error.message;
    }
    return {
      settings,
      record: record?.status ?? null,
      canIssue,
      review: {
        fingerprint,
        eligible: !reason,
        reason,
        originalInvoiceId,
      },
    };
  }

  async review(
    owner: VietnameseEInvoiceOwner,
    userId: string,
    input: VietnameseEInvoiceReviewInput,
    canIssue: boolean
  ) {
    const entity = await this.settings.requireEligibleEntity(owner);
    await this.uow.withinTransaction(async (tx) => {
      await this.records.lock(owner, tx);
      const invoice = await this.requireInvoice(owner, entity.legalEntityId, tx);
      const current = await this.records.get(owner, tx);
      if (current) {
        if (
          current.fingerprint === input.fingerprint &&
          current.payload.paymentMethod === input.paymentMethod &&
          current.payload.replaces?.reason === input.replacement?.reason &&
          current.agreementReference === input.replacement?.agreementReference
        ) {
          return;
        }
        if (!canRefreshReview(current, input.fingerprint)) {
          throw new ConflictError("This invoice already has a reviewed electronic document.");
        }
      }
      const configuration = await this.records.getSettings(owner, tx);
      if (
        !configuration?.enabled ||
        configuration.legalEntityId !== entity.legalEntityId ||
        !this.settings.available(owner, entity.taxCode)
      ) {
        throw new ValidationError(
          "Vietnamese e-invoice submissions are disabled for this workspace."
        );
      }
      if (eInvoiceFingerprint(invoice, configuration) !== input.fingerprint) {
        throw new ConflictError(
          "The issued invoice or series changed. Reload and review it again."
        );
      }
      const originalInvoiceId =
        invoice.sourceType === "invoice_correction" ? (invoice.sourceId ?? undefined) : undefined;
      const original = originalInvoiceId
        ? await this.records.get({ ...owner, invoiceId: originalInvoiceId }, tx)
        : null;
      const payload = buildVietnameseEInvoicePayload(
        invoice,
        entity.taxCode,
        configuration.series,
        input,
        original
      );
      assertVietnameseEInvoiceTiming(payload.issueDate, this.clock.now());
      await this.records.save(
        owner,
        {
          status: {
            invoiceId: invoice.id,
            refId: payload.refId,
            status: "REVIEWED",
            provider: "MISA_MEINVOICE",
            reviewedAt: this.clock.now().toISOString(),
            originalInvoiceId,
          },
          legalEntityId: entity.legalEntityId,
          reviewedBy: userId,
          fingerprint: input.fingerprint,
          attemptCount: 0,
          agreementReference: input.replacement?.agreementReference,
          payload,
        },
        tx
      );
      await this.log(owner, userId, "reviewed", { originalInvoiceId }, tx);
    });
    return this.getView(owner, canIssue);
  }

  async dispatch(
    owner: VietnameseEInvoiceOwner,
    userId: string,
    action: JobAction,
    canIssue: boolean
  ) {
    const entity = await this.settings.requireEligibleEntity(owner);
    await this.uow.withinTransaction(async (tx) => {
      await this.records.lock(owner, tx);
      const invoice = await this.requireInvoice(owner, entity.legalEntityId, tx);
      const current = await this.records.get(owner, tx);
      if (!current || current.legalEntityId !== entity.legalEntityId) {
        throw new NotFoundError("Review the electronic invoice first.");
      }
      const { status } = current.status;
      if (action === "submit" && status !== "REVIEWED") {
        return;
      }
      if (
        action !== "submit" &&
        (status === "REVIEWED" ||
          status === "REJECTED" ||
          (current.status.xml && current.status.authority?.number))
      ) {
        return;
      }
      if (action !== "reconcile") {
        const configuration = await this.records.getSettings(owner, tx);
        if (
          !configuration?.enabled ||
          configuration.legalEntityId !== entity.legalEntityId ||
          !this.settings.available(owner, entity.taxCode)
        ) {
          throw new ValidationError("New MISA submissions are disabled for this workspace.");
        }
        assertVietnameseEInvoiceTiming(current.payload.issueDate, this.clock.now());
        if (
          invoice.status === "CANCELED" ||
          (hasNotAttempted(current) &&
            eInvoiceFingerprint(invoice, configuration) !== current.fingerprint) ||
          configuration.series !== current.payload.series
        ) {
          throw new ConflictError("The issued invoice or series changed after review.");
        }
      }
      if (action === "submit") {
        const submittedAt = this.clock.now().toISOString();
        await this.records.save(
          owner,
          { ...current, status: { ...current.status, status: "SUBMITTED", submittedAt } },
          tx
        );
      }
      const resume = action === "retry" && status === "SUBMITTED" && hasNotAttempted(current);
      await this.enqueue(owner, resume ? "submit" : action, tx);
      await this.log(owner, userId, `${action}-requested`, {}, tx);
    });
    return this.getView(owner, canIssue);
  }

  async notification(authorization: string | undefined, refId: string) {
    const scope = this.settings.callbackScope(authorization);
    const owner = {
      tenantId: scope.tenantId,
      workspaceId: scope.workspaceId,
      invoiceId: refId.toLowerCase(),
    };
    await this.uow.withinTransaction(async (tx) => {
      const record = await this.records.get(owner, tx);
      if (
        record?.attemptCount &&
        record.payload.seller.taxCode === scope.taxCode &&
        (record.status.status === "SUBMITTED" ||
          (record.status.status === "ACCEPTED" &&
            (!record.status.xml || !record.status.authority?.number)))
      ) {
        await this.enqueue(owner, "reconcile", tx);
      }
    });
  }

  async download(owner: VietnameseEInvoiceOwner) {
    const entity = await this.settings.requireEligibleEntity(owner);
    await this.requireInvoice(owner, entity.legalEntityId);
    const record = await this.records.get(owner);
    if (!record?.status.xml || record.legalEntityId !== entity.legalEntityId) {
      throw new NotFoundError("The accepted provider XML is not yet available.");
    }
    const { bytes } = await this.readVerifiedArchive(owner, record.status.xml);
    return bytes;
  }

  async verifyOriginalForReplacement(owner: VietnameseEInvoiceOwner) {
    const entity = await this.settings.requireEligibleEntity(owner);
    await this.requireInvoice(owner, entity.legalEntityId);
    const record = await this.records.get(owner);
    if (
      !record ||
      record.legalEntityId !== entity.legalEntityId ||
      record.status.status !== "ACCEPTED" ||
      record.status.originalInvoiceId ||
      !record.status.xml ||
      !record.status.authority?.number
    ) {
      throw new ConflictError("An accepted original with archived XML is required.");
    }
    if (!record.replacementPreparation) {
      const configuration = await this.records.getSettings(owner);
      const settings = this.settings.view(
        owner,
        entity.legalEntityId,
        entity.taxCode,
        configuration
      );
      if (!settings.enabled || !settings.providerAvailable) {
        throw new ConflictError("Enable the verified MISA sandbox before preparing a replacement.");
      }
    }
    const { bytes, digest } = await this.readVerifiedArchive(owner, record.status.xml);
    if (!matchesVietnameseElectronicInvoiceNumber(bytes, record.status.authority.number)) {
      throw new ConflictError("The archived XML has conflicting invoice numbers.");
    }
    return { legalEntityId: entity.legalEntityId, xmlSha256: digest };
  }

  async verifyRejectedReplacementForRecovery(owner: VietnameseEInvoiceOwner) {
    const entity = await this.settings.requireEligibleEntity(owner);
    const invoice = await this.requireInvoice(owner, entity.legalEntityId);
    const record = await this.records.get(owner);
    const originalInvoiceId = rejectedReplacementOriginalId(invoice, record);
    if (!record || !originalInvoiceId) {
      throw new ConflictError("A definitively rejected electronic replacement is required.");
    }
    const original = await this.records.get({ ...owner, invoiceId: originalInvoiceId });
    if (!invoice.releasedRejectedCorrectionAt && !matchesUnreplacedOriginal(original, record)) {
      throw new ConflictError(
        "The rejected replacement must still refer to its accepted original."
      );
    }
    return { legalEntityId: entity.legalEntityId, originalInvoiceId };
  }

  private async readVerifiedArchive(
    owner: VietnameseEInvoiceOwner,
    archive: { sha256?: string; sizeBytes?: number }
  ) {
    const { sha256: digest, sizeBytes } = archive;
    const bytes = await this.xml.read(owner);
    if (!digest || !bytes || bytes.byteLength !== sizeBytes || sha256(bytes) !== digest) {
      throw new ConflictError("The archived XML did not pass its integrity check.");
    }
    return { bytes, digest };
  }

  private async requireInvoice(
    owner: VietnameseEInvoiceOwner,
    legalEntityId: string,
    tx?: TransactionContext
  ) {
    if (!z.string().uuid().safeParse(owner.invoiceId).success) {
      throw new NotFoundError("Vietnamese e-invoice not found.");
    }
    const invoice = await this.invoices.findById(owner.workspaceId, owner.invoiceId, tx);
    if (!invoice || invoice.currency !== "VND" || invoice.legalEntityId !== legalEntityId) {
      throw new NotFoundError("Vietnamese e-invoice not found.");
    }
    return invoice;
  }

  private enqueue(owner: VietnameseEInvoiceOwner, action: JobAction, tx: TransactionContext) {
    return this.outbox.enqueue(
      {
        eventType: VIETNAMESE_EINVOICE_JOB,
        tenantId: owner.tenantId,
        payload: { workspaceId: owner.workspaceId, invoiceId: owner.invoiceId, action },
      },
      tx
    );
  }

  private log(
    owner: VietnameseEInvoiceOwner,
    userId: string,
    action: string,
    metadata: Record<string, unknown>,
    tx: TransactionContext
  ) {
    return this.audit.log(
      {
        tenantId: owner.tenantId,
        userId,
        entityId: owner.invoiceId,
        entityType: "Invoice",
        action: `invoice.vn-einvoice.${action}`,
        metadata: { workspaceId: owner.workspaceId, ...metadata },
      },
      tx
    );
  }
}
