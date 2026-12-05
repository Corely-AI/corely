import { randomUUID } from "node:crypto";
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
  readVietnameseElectronicInvoiceNumber,
  sameVietnameseElectronicInvoiceNumber,
  sha256,
} from "./vietnamese-einvoice-payload";
import { VietnameseEInvoiceSettingsService } from "./vietnamese-einvoice-settings.service";

const retryIntervalMs = 60_000;
type Attempt = Pick<
  VietnameseEInvoiceRecord,
  "attemptCount" | "lastAttemptAt" | "lastAttemptToken"
>;
type LookupObservation = Attempt & { startedAt: number };
type SubmissionClaim = { reservation: string } | { observed: LookupObservation };

const sameAttempt = (observed: Attempt, current: Attempt) =>
  observed.attemptCount === current.attemptCount &&
  observed.lastAttemptAt === current.lastAttemptAt &&
  observed.lastAttemptToken === current.lastAttemptToken;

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
    if (!record || (record.status.xml && record.status.authority?.number)) {
      return;
    }
    if (record.status.status === "SUBMITTED" && record.attemptCount === 0) {
      if (action !== "submit") {
        return;
      }
      const reservation = await this.reserveFirstAttempt(owner);
      if (!reservation) {
        return;
      }
      record = await this.send(owner, { reservation });
      if (!record) {
        return;
      }
    }
    if (record.status.status === "SUBMITTED") {
      record = await this.reconcile(owner, record, action === "retry");
    }
    if (record.status.status === "ACCEPTED") {
      await this.archive(owner, record);
    }
  }

  private async reconcile(
    owner: VietnameseEInvoiceOwner,
    record: VietnameseEInvoiceRecord,
    retry: boolean
  ) {
    const observed = {
      attemptCount: record.attemptCount,
      lastAttemptAt: record.lastAttemptAt,
      lastAttemptToken: record.lastAttemptToken,
      startedAt: this.clock.now().getTime(),
    };
    const providerResult = await this.lookup(owner, record);
    if (retry && providerResult.status === "NOT_VISIBLE") {
      const sent = await this.send(owner, { observed });
      if (sent?.status.status === "SUBMITTED") {
        return this.applyResult(owner, await this.lookup(owner, sent), sent);
      }
      if (sent) {
        return sent;
      }
    }
    return this.applyResult(owner, providerResult, observed);
  }

  private reserveFirstAttempt(owner: VietnameseEInvoiceOwner) {
    return this.uow.withinTransaction(async (tx) => {
      await this.records.lock(owner, tx);
      const record = await this.records.get(owner, tx);
      if (!record || record.attemptCount !== 0 || (await this.blockedReason(owner, record, tx))) {
        return null;
      }
      const reservation = randomUUID();
      await this.records.save(owner, { ...record, pendingAttempt: reservation }, tx);
      return reservation;
    });
  }

  private async send(owner: VietnameseEInvoiceOwner, claim: SubmissionClaim) {
    const attempt = await this.uow.withinTransaction(async (tx) => {
      await this.records.lock(owner, tx);
      const record = await this.records.get(owner, tx);
      if (
        !record ||
        !this.canRecordAttempt(record, claim) ||
        (await this.blockedReason(owner, record, tx))
      ) {
        return null;
      }
      const current = {
        ...record,
        attemptCount: record.attemptCount + 1,
        lastAttemptAt: this.clock.now().toISOString(),
        lastAttemptToken: randomUUID(),
        pendingAttempt: undefined,
        pendingDispatch: true as const,
      };
      // Persist the attempt before touching the provider. A crash after this write is ambiguous.
      await this.records.save(owner, current, tx);
      await this.log(owner, record, "provider-attempted", { attempt: current.attemptCount }, tx);
      return { previous: record, current };
    });
    if (!attempt) {
      return null;
    }
    const { current, previous } = attempt;
    const dispatch = await this.uow.withinTransaction(async (tx) => {
      await this.records.lock(owner, tx);
      const record = await this.records.get(owner, tx);
      if (
        !record ||
        record.status.status !== "SUBMITTED" ||
        record.transactionId ||
        record.providerNumber ||
        !record.pendingDispatch ||
        !sameAttempt(current, record)
      ) {
        return null;
      }
      const reason = await this.blockedReason(owner, record, tx, "dispatch");
      if (reason) {
        await this.records.save(
          owner,
          {
            ...record,
            attemptCount: previous.attemptCount,
            lastAttemptAt: previous.lastAttemptAt,
            lastAttemptToken: previous.lastAttemptToken,
            pendingDispatch: undefined,
          },
          tx
        );
        await this.log(
          owner,
          record,
          "provider-request-skipped",
          { reason, attempt: current.attemptCount },
          tx
        );
        return { reason };
      }
      const dispatched = {
        ...record,
        lastAttemptAt: this.clock.now().toISOString(),
        lastAttemptToken: randomUUID(),
        pendingDispatch: undefined,
      };
      // Start the request under the lock, then release it before waiting for the response.
      const submission = this.provider.submit(dispatched.payload).then(
        (result) => ({ result }),
        (error: unknown) => ({ error })
      );
      // Lookups made before this request cannot be used to retry it.
      await this.records.save(owner, dispatched, tx);
      return { submission, dispatched };
    });
    if (!dispatch) {
      return null;
    }
    if ("reason" in dispatch) {
      if (dispatch.reason === "PROVIDER_UNAVAILABLE") {
        throw new VietnameseEInvoiceProviderUncertain();
      }
      return null;
    }
    const outcome = await dispatch.submission;
    if ("error" in outcome) {
      throw outcome.error;
    }
    return this.applyResult(owner, outcome.result, dispatch.dispatched);
  }

  private canRecordAttempt(record: VietnameseEInvoiceRecord, claim: SubmissionClaim) {
    if ("reservation" in claim) {
      return record.attemptCount === 0 && record.pendingAttempt === claim.reservation;
    }
    const { observed } = claim;
    const attemptedAt = Date.parse(record.lastAttemptAt ?? "");
    // A retry only takes ownership when it can record the attempt under the lock.
    return (
      record.attemptCount > 0 &&
      sameAttempt(observed, record) &&
      Number.isFinite(attemptedAt) &&
      observed.startedAt - attemptedAt >= retryIntervalMs
    );
  }

  private async blockedReason(
    owner: VietnameseEInvoiceOwner,
    record: VietnameseEInvoiceRecord,
    tx: TransactionContext,
    phase?: "dispatch"
  ) {
    const settings = await this.records.getSettings(owner, tx);
    if (
      !settings?.enabled ||
      settings.legalEntityId !== record.legalEntityId ||
      settings.series !== record.payload.series ||
      record.status.status !== "SUBMITTED" ||
      record.transactionId ||
      record.providerNumber ||
      (!phase && record.attemptCount >= 2)
    ) {
      return "SETTINGS_CHANGED";
    }
    const invoice = await this.invoices.findById(owner.workspaceId, owner.invoiceId, tx);
    if (
      !invoice?.number ||
      invoice.status === "DRAFT" ||
      invoice.status === "CANCELED" ||
      invoice.legalEntityId !== record.legalEntityId
    ) {
      return "INVOICE_CHANGED";
    }
    try {
      assertVietnameseEInvoiceTiming(record.payload.issueDate, this.clock.now());
    } catch (error) {
      if (!(error instanceof ValidationError)) {
        throw error;
      }
      return "ISSUE_DATE_PASSED";
    }
    if (!this.settings.available(owner, record.payload.seller.taxCode)) {
      if (phase === "dispatch") {
        return "PROVIDER_UNAVAILABLE";
      }
      throw new VietnameseEInvoiceProviderUncertain();
    }
    return undefined;
  }

  private lookup(owner: VietnameseEInvoiceOwner, record: VietnameseEInvoiceRecord) {
    this.requireProviderAvailable(owner, record);
    return this.provider.lookup(record.status.refId);
  }

  private requireProviderAvailable(
    owner: VietnameseEInvoiceOwner,
    record: VietnameseEInvoiceRecord
  ) {
    if (!this.settings.available(owner, record.payload.seller.taxCode)) {
      throw new VietnameseEInvoiceProviderUncertain();
    }
  }

  private applyResult(
    owner: VietnameseEInvoiceOwner,
    result: VietnameseEInvoiceProviderResult,
    observed: Attempt
  ) {
    return this.uow.withinTransaction(async (tx) => {
      await this.records.lock(owner, tx);
      const current = await this.records.get(owner, tx);
      if (!current) {
        throw new VietnameseEInvoiceProviderUncertain();
      }
      if (current.status.status !== "SUBMITTED" || !sameAttempt(observed, current)) {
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
        (current.transactionId &&
          result.transactionId &&
          current.transactionId !== result.transactionId) ||
        (current.providerNumber &&
          result.number &&
          !sameVietnameseElectronicInvoiceNumber(current.providerNumber, result.number))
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
    if (!authority || (record.status.xml && authority.number)) {
      return;
    }
    this.requireProviderAvailable(owner, record);
    const bytes = await this.provider.downloadXml(authority.transactionId);
    const digest = sha256(bytes);
    const xmlNumber = readVietnameseElectronicInvoiceNumber(bytes);
    if (
      xmlNumber.kind === "invalid" ||
      (xmlNumber.kind === "found" &&
        authority.number &&
        !sameVietnameseElectronicInvoiceNumber(xmlNumber.number, authority.number))
    ) {
      throw new VietnameseEInvoiceProviderUncertain();
    }
    let archiveNumber = xmlNumber.kind === "found" ? xmlNumber.number : authority.number;
    if (!archiveNumber) {
      const current = await this.lookup(owner, record);
      if (
        current.status !== "ACCEPTED" ||
        current.transactionId !== authority.transactionId ||
        current.authorityCode !== authority.authorityCode ||
        !current.number
      ) {
        throw new VietnameseEInvoiceProviderUncertain();
      }
      archiveNumber = current.number;
    }
    const numberToArchive = archiveNumber;
    const staged = record.status.xml ? undefined : await this.xml.stage(owner, bytes);
    await this.uow.withinTransaction(async (tx) => {
      await this.records.lock(owner, tx);
      const current = await this.records.get(owner, tx);
      if (
        !current?.status.authority ||
        current.status.authority.transactionId !== authority.transactionId ||
        (current.status.authority.number &&
          !sameVietnameseElectronicInvoiceNumber(current.status.authority.number, numberToArchive))
      ) {
        throw new VietnameseEInvoiceProviderUncertain();
      }
      if (current.status.xml) {
        if (current.status.xml.sha256 !== digest) {
          throw new VietnameseEInvoiceProviderUncertain();
        }
        if (current.status.authority.number) {
          return;
        }
      } else {
        if (!staged) {
          throw new VietnameseEInvoiceProviderUncertain();
        }
        await this.xml.register(owner, staged, tx);
      }
      await this.records.save(
        owner,
        {
          ...current,
          status: {
            ...current.status,
            authority: {
              ...current.status.authority,
              number: numberToArchive,
            },
            xml: current.status.xml ?? {
              sha256: digest,
              sizeBytes: bytes.byteLength,
              capturedAt: this.clock.now().toISOString(),
            },
          },
        },
        tx
      );
      await this.log(
        owner,
        record,
        current.status.xml ? "authority-number-recovered" : "xml-archived",
        { sha256: digest },
        tx
      );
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
