import { Inject, Injectable } from "@nestjs/common";
import {
  AUDIT_PORT,
  UNIT_OF_WORK,
  ValidationError,
  type AuditPort,
  type ClockPort,
  type TransactionContext,
  type UnitOfWorkPort,
} from "@corely/kernel";
import { CLOCK_PORT_TOKEN } from "../../../../shared/ports/clock.port";
import { VietnameseEInvoiceXmlPort } from "../../../documents/public";
import { PrismaInvoiceRepoAdapter } from "../../infrastructure/adapters/prisma-invoice-repository.adapter";
import type { InvoiceRepoPort } from "../ports/invoice-repository.port";
import {
  VietnameseEInvoiceProviderPort,
  VietnameseEInvoiceProviderUncertain,
  type VietnameseEInvoiceProviderResult,
} from "../ports/vietnamese-einvoice-provider.port";
import {
  VietnameseEInvoiceRecordsPort,
  type VietnameseEInvoiceOwner,
  type VietnameseEInvoiceRecord,
} from "../ports/vietnamese-einvoice-records.port";
import {
  assertVietnameseEInvoiceTiming,
  getVietnameseElectronicInvoiceNumber,
  sha256,
} from "./vietnamese-einvoice-payload";
import { VietnameseEInvoiceSettingsService } from "./vietnamese-einvoice-settings.service";

const retryIntervalMs = 60_000;

@Injectable()
export class VietnameseEInvoiceWorkerService {
  constructor(
    @Inject(PrismaInvoiceRepoAdapter) private readonly invoices: Pick<InvoiceRepoPort, "findById">,
    private readonly records: VietnameseEInvoiceRecordsPort,
    private readonly provider: VietnameseEInvoiceProviderPort,
    @Inject(VietnameseEInvoiceSettingsService)
    private readonly settings: Pick<VietnameseEInvoiceSettingsService, "available">,
    private readonly xml: VietnameseEInvoiceXmlPort,
    @Inject(UNIT_OF_WORK) private readonly uow: UnitOfWorkPort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort
  ) {}

  async process(owner: VietnameseEInvoiceOwner, action: "submit" | "reconcile" | "retry") {
    let record = await this.records.get(owner);
    if (
      !record ||
      record.status.xml ||
      !this.settings.available(owner, record.payload.seller.taxCode)
    ) {
      return;
    }
    if (record.status.status === "ACCEPTED") {
      await this.archive(owner, record);
      return;
    }
    if (record.status.status !== "SUBMITTED") {
      return;
    }

    if (action === "submit" && record.attemptCount === 0) {
      const attempt = await this.claim(owner, false);
      if (!attempt) {
        return;
      }
      record = await this.applyResult(owner, await this.provider.submit(attempt.payload));
      if (record.status.status === "REJECTED") {
        return;
      }
    }

    let providerResult = await this.provider.lookup(record.status.refId);
    if (action === "retry" && providerResult.status === "NOT_VISIBLE") {
      const attempt = await this.claim(owner, true);
      if (attempt) {
        record = await this.applyResult(owner, await this.provider.submit(attempt.payload));
        if (record.status.status === "REJECTED") {
          return;
        }
        providerResult = await this.provider.lookup(record.status.refId);
      }
    }
    record = await this.applyResult(owner, providerResult);
    if (record.status.status === "ACCEPTED") {
      await this.archive(owner, record);
    }
  }

  private claim(owner: VietnameseEInvoiceOwner, retry: boolean) {
    return this.uow.withinTransaction(async (tx) => {
      await this.records.lock(owner, tx);
      const record = await this.records.get(owner, tx);
      const settings = await this.records.getSettings(owner, tx);
      const now = this.clock.now();
      if (
        !record ||
        !settings?.enabled ||
        settings.legalEntityId !== record.legalEntityId ||
        settings.series !== record.payload.series ||
        record.status.status !== "SUBMITTED" ||
        record.transactionId ||
        !this.settings.available(owner, record.payload.seller.taxCode) ||
        (!retry && record.attemptCount > 0) ||
        record.attemptCount >= 2 ||
        (record.lastAttemptAt && now.getTime() - Date.parse(record.lastAttemptAt) < retryIntervalMs)
      ) {
        return null;
      }
      const invoice = await this.invoices.findById(owner.workspaceId, owner.invoiceId, tx);
      if (
        !invoice ||
        invoice.status === "CANCELED" ||
        invoice.legalEntityId !== record.legalEntityId
      ) {
        return null;
      }
      try {
        assertVietnameseEInvoiceTiming(record.payload.issueDate, now);
      } catch (error) {
        if (!(error instanceof ValidationError)) {
          throw error;
        }
        return null;
      }
      const next = {
        ...record,
        attemptCount: record.attemptCount + 1,
        lastAttemptAt: now.toISOString(),
      };
      await this.records.save(owner, next, tx);
      await this.log(owner, record, "provider-attempted", { attempt: next.attemptCount }, tx);
      return next;
    });
  }

  private applyResult(owner: VietnameseEInvoiceOwner, result: VietnameseEInvoiceProviderResult) {
    return this.uow.withinTransaction(async (tx) => {
      await this.records.lock(owner, tx);
      const current = await this.records.get(owner, tx);
      if (!current) {
        throw new VietnameseEInvoiceProviderUncertain();
      }
      if (current.status.status !== "SUBMITTED") {
        return current;
      }
      const lastCheckedAt = this.clock.now().toISOString();
      if (result.status === "NOT_VISIBLE") {
        const next = {
          ...current,
          status: { ...current.status, lastCheckedAt, lastProviderCode: "AWAITING_PROVIDER" },
        };
        await this.records.save(owner, next, tx);
        return next;
      }
      if (
        current.transactionId &&
        result.transactionId &&
        current.transactionId !== result.transactionId
      ) {
        throw new VietnameseEInvoiceProviderUncertain();
      }
      const next: VietnameseEInvoiceRecord = {
        ...current,
        transactionId: result.transactionId ?? current.transactionId,
        providerNumber: result.number ?? current.providerNumber,
        status: {
          ...current.status,
          lastCheckedAt,
          status: result.status,
          lastProviderCode: "code" in result ? result.code : undefined,
        },
      };
      if (result.status === "ACCEPTED") {
        if (
          (current.payload.replaces && result.referenceType !== 1) ||
          (!current.payload.replaces &&
            result.referenceType !== undefined &&
            result.referenceType !== 0)
        ) {
          throw new VietnameseEInvoiceProviderUncertain();
        }
        next.status.authority = {
          transactionId: result.transactionId,
          authorityCode: result.authorityCode,
          series: current.payload.series,
          issueDate: current.payload.issueDate,
          number: next.providerNumber,
        };
        if (next.status.originalInvoiceId) {
          const originalOwner = { ...owner, invoiceId: next.status.originalInvoiceId };
          const original = await this.records.get(originalOwner, tx);
          if (
            !original ||
            original.status.status !== "ACCEPTED" ||
            (original.status.replacedByInvoiceId &&
              original.status.replacedByInvoiceId !== owner.invoiceId)
          ) {
            throw new VietnameseEInvoiceProviderUncertain();
          }
          await this.records.save(
            originalOwner,
            { ...original, status: { ...original.status, replacedByInvoiceId: owner.invoiceId } },
            tx
          );
        }
        await this.log(owner, next, "provider-accepted", {}, tx);
      } else if (result.status === "REJECTED") {
        await this.log(owner, next, "provider-rejected", { code: result.code }, tx);
      }
      await this.records.save(owner, next, tx);
      return next;
    });
  }

  private async archive(owner: VietnameseEInvoiceOwner, record: VietnameseEInvoiceRecord) {
    const authority = record.status.authority;
    if (!authority || record.status.xml) {
      return;
    }
    const bytes = await this.provider.downloadXml(authority.transactionId);
    const digest = sha256(bytes);
    const number = getVietnameseElectronicInvoiceNumber(bytes);
    if (
      authority.number &&
      number &&
      authority.number.replace(/^0+(?=\d)/, "") !== number.replace(/^0+(?=\d)/, "")
    ) {
      throw new VietnameseEInvoiceProviderUncertain();
    }
    const staged = await this.xml.stage(owner, bytes);
    await this.uow.withinTransaction(async (tx) => {
      await this.records.lock(owner, tx);
      const current = await this.records.get(owner, tx);
      if (
        !current?.status.authority ||
        current.status.authority.transactionId !== authority.transactionId
      ) {
        throw new VietnameseEInvoiceProviderUncertain();
      }
      if (current.status.xml) {
        if (current.status.xml.sha256 !== digest) {
          throw new VietnameseEInvoiceProviderUncertain();
        }
        return;
      }
      await this.xml.register(owner, staged, tx);
      await this.records.save(
        owner,
        {
          ...current,
          status: {
            ...current.status,
            authority: {
              ...current.status.authority,
              number: number ?? current.status.authority.number,
            },
            xml: {
              sha256: digest,
              sizeBytes: bytes.byteLength,
              capturedAt: this.clock.now().toISOString(),
            },
          },
        },
        tx
      );
      await this.log(owner, record, "xml-archived", { sha256: digest }, tx);
    });
  }

  private log(
    owner: VietnameseEInvoiceOwner,
    record: VietnameseEInvoiceRecord,
    action: string,
    metadata: Record<string, unknown>,
    tx: TransactionContext
  ) {
    return this.audit.log(
      {
        tenantId: owner.tenantId,
        userId: record.reviewedBy,
        entityId: owner.invoiceId,
        entityType: "Invoice",
        action: `invoice.vn-einvoice.${action}`,
        metadata: {
          workspaceId: owner.workspaceId,
          refId: record.status.refId,
          source: "misa-outbox",
          ...metadata,
        },
      },
      tx
    );
  }
}
