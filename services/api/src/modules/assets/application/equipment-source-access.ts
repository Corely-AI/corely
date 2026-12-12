import { ForbiddenException, Inject, Injectable } from "@nestjs/common";
import type { TransactionContext, UseCaseContext } from "@corely/kernel";
import { AssetsAccessService, EquipmentPermissionSets } from "./assets-access.service";
import { ASSETS_REPOSITORY, type AssetsRepositoryPort } from "./ports/assets-repository.port";

/** Lets other modules check, on every read, whether a person may open a linked item. */
@Injectable()
export class EquipmentSourceAccess {
  constructor(
    @Inject(ASSETS_REPOSITORY) private readonly repo: AssetsRepositoryPort,
    private readonly access: AssetsAccessService
  ) {}

  async canRead(id: string, ctx: UseCaseContext, tx?: TransactionContext): Promise<boolean> {
    try {
      const { scope } = await this.access.authorize(ctx, EquipmentPermissionSets.read, tx);
      return Boolean(await this.repo.getEquipment(scope, id, tx));
    } catch (error) {
      if (error instanceof ForbiddenException) {
        return false;
      }
      throw error;
    }
  }
}
