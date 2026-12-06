import { Inject, Injectable } from "@nestjs/common";
import { UNIT_OF_WORK, type TransactionContext, type UnitOfWorkPort } from "@corely/kernel";
import type { RequestRef } from "../../domain/ceremony";
import { CeremonyRepository } from "../ports/ceremony.repository";
import { CeremonyTransitionsService } from "../services/ceremony-transitions.service";

@Injectable()
export class ExpireSignRequestsUseCase {
  constructor(
    private readonly transitions: CeremonyTransitionsService,
    private readonly repo: CeremonyRepository,
    @Inject(UNIT_OF_WORK) private readonly uow: UnitOfWorkPort
  ) {}

  async closeBoundRequest(ref: RequestRef, now: Date, tx: TransactionContext) {
    await this.repo.lock(ref, tx);
    const ceremony = await this.repo.ceremony(ref, tx);
    if (ceremony?.status === "SENT") {
      const status = ceremony.expiresAt <= now ? "EXPIRED" : "VOID";
      await this.transitions.terminate(ref, status, "system", tx);
    }
  }

  async execute() {
    await this.repo.clearExpiredSessions(new Date());
    for (const ref of await this.repo.expired(new Date())) {
      await this.uow.withinTransaction(async (tx) => {
        await this.repo.lock(ref, tx);
        const c = await this.repo.ceremony(ref, tx);
        if (c?.status === "SENT" && c.expiresAt <= new Date()) {
          await this.transitions.terminate(ref, "EXPIRED", "system", tx);
        }
      });
    }
  }
}
