import {
  type FinanceFollowUpReference,
  type FinanceFollowUpSettings,
  type FinanceRegisterRecord,
} from "@corely/contracts";
import type { UseCaseContext } from "@corely/kernel";
import { Injectable } from "@nestjs/common";
import { stableDigest } from "../../../shared/utils/stable-digest";
import { PaymentBatchService } from "../../payment-batches/public";
import { PaymentReconciliationService } from "../../payment-batches/public/reconciliation";
import { followUpDueOn, localFollowUpDate } from "./finance-follow-up-schedule";
import { ListFinanceInbox } from "./list-finance-inbox";

export type FinanceFollowUpFact = {
  reference: FinanceFollowUpReference;
  label: string;
  dueOn: string;
  revision: string;
  active: boolean;
};

export const followUpId = (reference: FinanceFollowUpReference) =>
  stableDigest(
    reference.kind === "RECORD"
      ? [reference.kind, reference.source, reference.id, reference.purpose]
      : [
          reference.kind,
          reference.batchId,
          reference.source.kind,
          reference.source.id,
          reference.purpose,
        ]
  );

@Injectable()
export class FinanceFollowUpFacts {
  constructor(
    private readonly inbox: ListFinanceInbox,
    private readonly batches: PaymentBatchService,
    private readonly reconciliation: PaymentReconciliationService
  ) {}

  async page(
    ctx: UseCaseContext,
    settings: FinanceFollowUpSettings,
    cursor?: string,
    batchId?: string
  ) {
    if (batchId) {
      return { facts: await this.batch(ctx, settings, batchId), nextCursor: null };
    }
    const result = await this.inbox.register({ pageSize: 20, cursor }, ctx);
    return {
      facts: result.items.flatMap((record) => this.record(record, settings)),
      nextCursor: result.nextCursor,
    };
  }

  async current(
    ctx: UseCaseContext,
    settings: FinanceFollowUpSettings,
    reference: FinanceFollowUpReference
  ) {
    const id = followUpId(reference);
    if (reference.kind === "BATCH") {
      return (await this.batch(ctx, settings, reference.batchId)).find(
        (fact) => followUpId(fact.reference) === id
      );
    }
    const result = await this.inbox.register(
      {
        pageSize: 1,
        source: reference.source,
        recordId: reference.id,
      },
      ctx
    );
    return result.items
      .flatMap((record) => this.record(record, settings))
      .find((fact) => followUpId(fact.reference) === id);
  }

  private record(
    record: FinanceRegisterRecord,
    settings: FinanceFollowUpSettings
  ): FinanceFollowUpFact[] {
    const { source, id, register } = record;
    if (source !== "VENDOR_BILL" && source !== "CLAIM") {
      return [];
    }
    const received = localFollowUpDate(new Date(register.receivedAt), settings.timeZone);
    const label = record.label ?? register.reference ?? record.counterparty ?? id;
    const review = record.reviewStatus === "PENDING";
    const payment =
      record.reviewStatus === "APPROVED" &&
      (record.paymentStatus === "OUTSTANDING" ||
        record.paymentStatus === "PARTIAL" ||
        record.paymentStatus === "NOT_DUE") &&
      (register.outstandingMinor ?? 0) > 0;
    return [
      {
        reference: { kind: "RECORD", source, id, purpose: "REVIEW" },
        label,
        active: review,
        dueOn: followUpDueOn(received, settings.rules.REVIEW.offsetDays),
        revision: stableDigest([
          record.revision,
          record.reviewStatus,
          register.assignedReviewer,
          register.receivedAt,
        ]),
      },
      {
        reference: { kind: "RECORD", source, id, purpose: "PAYMENT" },
        label,
        active: payment,
        dueOn: followUpDueOn(register.dueDate ?? received, settings.rules.PAYMENT.offsetDays),
        revision: stableDigest([
          record.revision,
          record.reviewStatus,
          record.paymentStatus,
          register.ownerStatus,
          register.outstandingMinor,
          record.currency,
          register.dueDate,
          register.paymentReference,
        ]),
      },
    ];
  }

  private async batch(
    ctx: UseCaseContext,
    settings: FinanceFollowUpSettings,
    batchId: string
  ): Promise<FinanceFollowUpFact[]> {
    const [batch, settlement] = await Promise.all([
      this.batches.get(batchId, ctx),
      this.reconciliation.get(batchId, ctx),
    ]);
    const received = localFollowUpDate(new Date(batch.manifest.createdAt), settings.timeZone);
    const dueDates = new Map(
      batch.lines.map(({ source, dueDate }) => [`${source.kind}:${source.id}`, dueDate])
    );
    return settlement.lines.flatMap((line): FinanceFollowUpFact[] => {
      const due = dueDates.get(`${line.source.kind}:${line.source.id}`) ?? received;
      const creditAnchor =
        line.evidence.filter(({ reversedAt }) => !reversedAt).at(-1)?.paidOn ?? due;
      const enabled = !settlement.cancelled && settlement.version === batch.manifest.version;
      const revision = stableDigest([
        batch.manifest.version,
        line.revision,
        line.creditVerification,
      ]);
      return [
        {
          reference: { kind: "BATCH", batchId, source: line.source, purpose: "PAYMENT" },
          label: line.documentRef,
          active: enabled && line.canConfirm && line.outstandingMinor > 0,
          dueOn: followUpDueOn(due, settings.rules.PAYMENT.offsetDays),
          revision,
        },
        {
          reference: { kind: "BATCH", batchId, source: line.source, purpose: "CREDIT" },
          label: line.documentRef,
          active:
            enabled &&
            line.source.kind === "BILL" &&
            line.settledMinor > 0 &&
            line.creditVerification !== null &&
            ["UNRECORDED", "PARTIAL", "MISMATCHED"].includes(line.creditVerification),
          dueOn: followUpDueOn(creditAnchor, settings.rules.CREDIT.offsetDays),
          revision,
        },
      ];
    });
  }
}
