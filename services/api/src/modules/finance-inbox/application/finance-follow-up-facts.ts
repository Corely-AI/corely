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
import { SupplierTopUps } from "../../purchasing/public";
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
    private readonly reconciliation: PaymentReconciliationService,
    private readonly topUps: SupplierTopUps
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
      facts: (
        await Promise.all(result.items.map((record) => this.record(ctx, record, settings)))
      ).flat(),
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
    const record = result.items[0];
    return record
      ? (await this.record(ctx, record, settings)).find((fact) => followUpId(fact.reference) === id)
      : undefined;
  }

  private async record(
    ctx: UseCaseContext,
    record: FinanceRegisterRecord,
    settings: FinanceFollowUpSettings
  ): Promise<FinanceFollowUpFact[]> {
    const { source, id, register } = record;
    if (source !== "VENDOR_BILL" && source !== "CLAIM") {
      return [];
    }
    const received = localFollowUpDate(new Date(register.receivedAt), settings.timeZone);
    const reviewAnchor = register.reviewSubmittedAt
      ? localFollowUpDate(new Date(register.reviewSubmittedAt), settings.timeZone)
      : received;
    const label = record.label ?? register.reference ?? record.counterparty ?? id;
    const review = record.reviewStatus === "PENDING";
    const payment =
      record.reviewStatus === "APPROVED" &&
      (record.paymentStatus === "OUTSTANDING" ||
        record.paymentStatus === "PARTIAL" ||
        record.paymentStatus === "NOT_DUE") &&
      (register.outstandingMinor ?? 0) > 0;
    const facts: FinanceFollowUpFact[] = [
      {
        reference: { kind: "RECORD", source, id, purpose: "REVIEW" },
        label,
        active: review,
        dueOn: followUpDueOn(reviewAnchor, settings.rules.REVIEW.offsetDays),
        revision: stableDigest([
          record.revision,
          record.reviewStatus,
          register.assignedReviewer,
          register.reviewSubmittedAt ?? register.receivedAt,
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
    if (source === "VENDOR_BILL") {
      const credit = await this.credit(ctx, settings, id, label);
      if (credit) {
        facts.push(credit);
      }
    }
    return facts;
  }

  private async credit(
    ctx: UseCaseContext,
    settings: FinanceFollowUpSettings,
    id: string,
    label: string
  ): Promise<FinanceFollowUpFact | null> {
    if (!ctx.tenantId || !ctx.workspaceId) {
      return null;
    }
    const owner = await this.topUps.financeCreditFollowUp(
      { tenantId: ctx.tenantId, workspaceId: ctx.workspaceId },
      id
    );
    return (
      owner && {
        reference: { kind: "RECORD", source: "VENDOR_BILL", id, purpose: "CREDIT" },
        label,
        active: owner.active,
        dueOn: followUpDueOn(owner.anchor, settings.rules.CREDIT.offsetDays),
        revision: owner.revision,
      }
    );
  }

  private async batch(
    ctx: UseCaseContext,
    settings: FinanceFollowUpSettings,
    batchId: string
  ): Promise<FinanceFollowUpFact[]> {
    const [batch, settlement] = await Promise.all([
      this.batches.get(batchId, ctx),
      this.reconciliation.getForFinanceFollowUp(batchId, ctx),
    ]);
    const received = localFollowUpDate(new Date(batch.manifest.createdAt), settings.timeZone);
    const dueDates = new Map(
      batch.lines.map(({ source, dueDate }) => [`${source.kind}:${source.id}`, dueDate])
    );
    const enabled = !settlement.cancelled && settlement.version === batch.manifest.version;
    const facts = await Promise.all(
      settlement.lines.map(async (line): Promise<FinanceFollowUpFact[]> => {
        const due = dueDates.get(`${line.source.kind}:${line.source.id}`) ?? received;
        const items: FinanceFollowUpFact[] = [
          {
            reference: { kind: "BATCH", batchId, source: line.source, purpose: "PAYMENT" },
            label: line.documentRef,
            active: enabled && line.canConfirm && line.outstandingMinor > 0,
            dueOn: followUpDueOn(due, settings.rules.PAYMENT.offsetDays),
            revision: stableDigest([batch.manifest.version, line.revision]),
          },
        ];
        if (enabled && line.source.kind === "BILL") {
          const credit = await this.credit(ctx, settings, line.source.id, line.documentRef);
          if (credit) {
            items.push(credit);
          }
        }
        return items;
      })
    );
    return facts.flat();
  }
}
