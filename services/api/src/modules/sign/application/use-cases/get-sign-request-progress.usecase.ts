import { Inject, Injectable } from "@nestjs/common";
import {
  UNIT_OF_WORK,
  type TransactionContext,
  type UnitOfWorkPort,
  type UseCaseContext,
} from "@corely/kernel";
import type { RequestRef } from "../../domain/ceremony";
import { CeremonyRepository } from "../ports/ceremony.repository";
import { effectiveCeremonyStatus } from "../../domain/signing-lifecycle";
import { SignRequestAccessService } from "../services/sign-request-access.service";

@Injectable()
export class GetSignRequestProgressUseCase {
  constructor(
    private readonly repo: CeremonyRepository,
    @Inject(UNIT_OF_WORK) private readonly uow: UnitOfWorkPort,
    private readonly requestAccess: SignRequestAccessService
  ) {}

  /** Scoped read for trusted workflows that already own the bound request reference. */
  async workflowSnapshot(ref: RequestRef, tx: TransactionContext) {
    await this.repo.lock(ref, tx);
    const ceremony = await this.repo.ceremony(ref, tx);
    if (!ceremony) {
      return null;
    }
    const [signer, ...others] = await this.repo.signers(ref, tx);
    if (!signer || others.length) {
      return null;
    }
    return {
      acceptedAt: signer.acceptedAt,
      artifactSha256: ceremony.status === "COMPLETED" ? ceremony.artifactSha256 : null,
    };
  }

  execute(ctx: UseCaseContext, id: string) {
    return this.uow.withinTransaction(async (tx) => {
      const { ref } = await this.requestAccess.requireOwner(ctx, id, "sign.requests.read", tx),
        c = await this.repo.ceremony(ref, tx);
      const signers = c ? await this.repo.signers(ref, tx) : [];
      return {
        sentAt: c?.sentAt.toISOString() ?? null,
        verifiedAt: c?.verifiedAt?.toISOString() ?? null,
        finalizationFailed: c?.finalizationFailed ?? false,
        status: effectiveCeremonyStatus(c, new Date()),
        expiresAt: c?.expiresAt.toISOString() ?? null,
        recipients: signers.map((s) => ({
          roleId: s.roleId,
          status: s.status,
          deliveredAt: s.deliveredAt?.toISOString() ?? null,
          acceptedAt: s.acceptedAt?.toISOString() ?? null,
        })),
      };
    });
  }
}
