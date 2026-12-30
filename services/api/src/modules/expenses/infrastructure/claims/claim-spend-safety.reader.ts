import { currencyMinorUnitDigits, type ExpenseClaimSubmission } from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";
import { Injectable } from "@nestjs/common";
import { SpendOriginalFingerprints } from "../../../documents/spend-originals.public";
import {
  duplicateSpendReason,
  spendAmountAtScale,
  type SpendFacts,
  type SpendScope,
  type SpendSourceReader,
} from "../../../../shared/spend-safety/facts";
import { nearbyDates } from "../../../../shared/spend-safety/merchant-match";
import { ExpenseClaimRepository } from "../../application/claims/claim-repository.port";
import { paymentSubmission } from "../../domain/claims/claim-export";
import { lastSubmission, type ExpenseClaimRecord } from "../../domain/claims/expense-claim";

@Injectable()
export class ClaimSpendSafetyReader implements SpendSourceReader {
  constructor(
    private readonly claims: ExpenseClaimRepository,
    private readonly documents: SpendOriginalFingerprints
  ) {}

  async find(scope: SpendScope, id: string, tx?: TransactionContext) {
    const claim = await this.claims.get(scope, id, tx);
    if (!claim) {
      return null;
    }
    const facts = this.facts(claim);
    const original =
      claim.status === "DRAFT" || claim.status === "RETURNED" ? null : lastSubmission(claim);
    const receipts = original?.receipts ?? claim.receipts;
    if (receipts.length) {
      const entries = receipts.map((receipt) => ({
        id: `claim-${claim.id}-${receipt.id}`,
        hash: receipt.sha256,
      }));
      const saved = await this.documents.find(
        scope,
        "RECEIPT",
        { ids: entries.map(({ id }) => id) },
        tx
      );
      if (entries.some(({ id, hash }) => saved.get(id) !== hash)) {
        facts.reasons.push("MISSING_EVIDENCE");
      }
    }
    return facts;
  }

  async candidates(scope: SpendScope, subject: SpendFacts, tx?: TransactionContext) {
    const { date, currency } = subject;
    const amountCents = currency
      ? spendAmountAtScale(subject, currencyMinorUnitDigits(currency))
      : null;
    const match = {
      sha256: subject.hashes,
      facts:
        amountCents !== null && date && currency
          ? nearbyDates(date).map((expenseDate) => ({ amountCents, currency, expenseDate }))
          : [],
    };
    const exceptId = subject.source.kind === "CLAIM" ? subject.source.id : "";
    const candidates: SpendFacts[] = [];
    let afterId: string | undefined;
    do {
      const records = await this.claims.similar(scope, exceptId, match, {
        includeApprovedHistory: true,
        tx,
        ...(afterId ? { afterId } : {}),
      });
      for (const claim of records) {
        const current = claim.status === "APPROVED" ? lastSubmission(claim) : null;
        const settled = claim.reimbursements
          .filter((payment) => !payment.voided)
          .map((payment) => paymentSubmission(claim, payment));
        const submissions = new Map<number, ExpenseClaimSubmission>();
        for (const submission of [current, ...settled]) {
          if (submission) {
            submissions.set(submission.number, submission);
          }
        }
        for (const submission of [...submissions.values()].sort((a, b) => b.number - a.number)) {
          const candidate = this.facts(claim, submission);
          if (duplicateSpendReason(subject, candidate)) {
            candidates.push(candidate);
          }
        }
      }
      afterId = records.at(-1)?.id;
    } while (afterId);
    return candidates;
  }

  private facts(claim: ExpenseClaimRecord, snapshot?: ExpenseClaimSubmission): SpendFacts {
    const current =
      snapshot ??
      (claim.status === "DRAFT" || claim.status === "RETURNED" ? null : lastSubmission(claim));
    const facts = current?.facts ?? claim.draft;
    const receipts = current?.receipts ?? claim.receipts;
    return {
      source: { kind: "CLAIM", id: claim.id },
      basis: current ? [current.number, current.version, current.facts] : [claim.version, facts],
      partyId: null,
      partyName: facts.merchant,
      invoiceNumber: null,
      date: facts.expenseDate,
      currency: facts.currency,
      amount: facts.amountCents,
      scale: currencyMinorUnitDigits(facts.currency),
      hashes: receipts.map((receipt) => receipt.sha256).sort(),
      reasons: claim.status === "REJECTED" || claim.status === "WITHDRAWN" ? ["DISPUTED"] : [],
    };
  }
}
