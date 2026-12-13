import { ConflictException, Inject, Injectable } from "@nestjs/common";
import {
  ApprovalPolicyStepSchema,
  ApprovalRulesSchema,
  ExpenseClaimRoutingMissingCode,
} from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";
import { z } from "zod";
import { ApprovalPolicyService, matchesApprovalRules } from "../../../approvals/public";
import type { ClaimApproval } from "../../domain/claims/expense-claim";
import { ClaimAccessService } from "./claim-access.service";
import { ExpenseClaimRepository, type ClaimScope } from "./claim-repository.port";

const policySpec = z.object({
  meta: z.object({
    policy: z.object({
      rules: ApprovalRulesSchema.nullable(),
      steps: z.tuple([ApprovalPolicyStepSchema]),
    }),
  }),
});

type ClaimFacts = { amountCents: number; currency: string };

/** Finds the reviewer of a claim from the workspace's approval policies. */
@Injectable()
export class ClaimRoutingService {
  constructor(
    private readonly repo: ExpenseClaimRepository,
    private readonly access: ClaimAccessService,
    @Inject(ApprovalPolicyService)
    private readonly policies: Pick<ApprovalPolicyService, "findActiveClaimReviewPolicy">
  ) {}

  /**
   * The highest matching amount decides, then the default reviewer. Nobody reviews their own
   * claim: the alternate reviewer takes it. Without an eligible reviewer the claim stays a draft.
   */
  async route(
    scope: ClaimScope,
    claimantUserId: string,
    facts: ClaimFacts,
    tx: TransactionContext
  ): Promise<{ approval: ClaimApproval; limitCents: number | null }> {
    const routed = await this.findRoute(scope, claimantUserId, facts, tx);
    if (routed) {
      return routed;
    }
    throw new ConflictException({
      code: ExpenseClaimRoutingMissingCode,
      message: "No reviewer is available for this claim. Your draft is still saved.",
    });
  }

  async findRoute(
    scope: ClaimScope,
    claimantUserId: string,
    facts: ClaimFacts,
    tx: TransactionContext
  ) {
    const settings = await this.repo.settings(scope, tx);
    if (settings) {
      const byAmount = [...settings.thresholds].sort((a, b) => b.amountCents - a.amountCents);
      const candidates = [...byAmount.map(({ policyId }) => policyId), settings.defaultPolicyId];
      for (const policyId of candidates) {
        const policy = await this.policy(scope, policyId, tx);
        if (policy && !matchesApprovalRules(policy.rules, facts)) {
          continue;
        }
        const approval =
          policy?.reviewerUserId === claimantUserId
            ? await this.alternate(scope, settings.alternatePolicyId, claimantUserId, tx)
            : policy && { policyId, reviewerUserId: policy.reviewerUserId };
        if (approval && (await this.access.canReview(scope, approval.reviewerUserId, tx))) {
          const limit = settings.limits.find(({ currency }) => currency === facts.currency);
          return { approval, limitCents: limit?.amountCents ?? null };
        }
        break;
      }
    }
    return null;
  }

  /** The reviewer and rules of one route, or null when the policy is missing or inactive. */
  async policy(scope: ClaimScope, policyId: string, tx?: TransactionContext) {
    const definition = await this.policies.findActiveClaimReviewPolicy(
      scope.tenantId,
      policyId,
      tx
    );
    const spec = definition && policySpec.safeParse(JSON.parse(definition.spec));
    const { rules, steps } = (spec?.success && spec.data.meta.policy) || {};
    const reviewerUserId = steps?.[0].assigneeUserId;
    return reviewerUserId ? { reviewerUserId, rules: rules ?? {} } : null;
  }

  private async alternate(
    scope: ClaimScope,
    policyId: string | null,
    claimantUserId: string,
    tx: TransactionContext
  ): Promise<ClaimApproval | null> {
    const policy = policyId && (await this.policy(scope, policyId, tx));
    return policy && policy.reviewerUserId !== claimantUserId
      ? { policyId, reviewerUserId: policy.reviewerUserId }
      : null;
  }
}
