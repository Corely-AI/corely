import { Injectable } from "@nestjs/common";
import type {
  RegisterActor,
  RegisterFacts,
  RegisterSourceReader,
} from "../../../integrations/public/register-source";
import { lastSubmission } from "../../domain/claims/expense-claim";
import { ExpenseClaimRepository } from "./claim-repository.port";

@Injectable()
export class ClaimRegisterSource implements RegisterSourceReader {
  readonly kind = "expense-claim";

  constructor(private readonly claims: ExpenseClaimRepository) {}

  async read(actor: RegisterActor, id: string): Promise<RegisterFacts | null> {
    const claim = await this.claims.get(actor, id);
    const submission = claim ? lastSubmission(claim) : undefined;
    if (claim?.status !== "APPROVED" || !submission) return null;
    return {
      identity: String(submission.version),
      type: "Expense claim",
      category: submission.facts.category,
      reference: claim.id,
      received: submission.submittedAt.slice(0, 10),
      minor: submission.facts.amountCents,
      scale: 2,
      currency: submission.facts.currency,
      status: "approved",
      path: `/expenses/claims/${encodeURIComponent(id)}`,
    };
  }
}
