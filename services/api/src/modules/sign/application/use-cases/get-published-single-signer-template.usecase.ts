import { ConflictException, Injectable } from "@nestjs/common";
import type { TransactionContext, UseCaseContext } from "@corely/kernel";
import { SignDraftRepository } from "../ports/sign-draft.repository";
import { SignAccessService } from "../services/sign-access.service";

export const singleSignerTemplatePermissions = [
  "sign.templates.manage",
  "sign.requests.create",
  "sign.requests.read",
  "sign.requests.send",
] as const;

@Injectable()
export class GetPublishedSingleSignerTemplateUseCase {
  constructor(
    private readonly access: SignAccessService,
    private readonly templates: SignDraftRepository
  ) {}

  async execute(
    context: UseCaseContext,
    templateId: string,
    revision: number,
    tx?: TransactionContext
  ): Promise<{ roleId: string }> {
    const { scope } = await this.access.authorize(context, tx, [
      "sign.templates.manage",
      "sign.requests.create",
      "sign.requests.read",
      "sign.requests.send",
    ]);
    const id = templateId.toLowerCase();
    const [latest, publication, version] = await Promise.all([
      this.templates.latest(scope, id, tx),
      this.templates.publication(scope, id, revision, tx),
      this.templates.version(scope, id, revision, tx),
    ]);
    const roles = version?.layout.roles;
    if (!latest || latest.archived || !publication || roles?.length !== 1) {
      throw new ConflictException("Select a published Corely Sign template with one recipient.");
    }
    return { roleId: roles[0].id };
  }
}
