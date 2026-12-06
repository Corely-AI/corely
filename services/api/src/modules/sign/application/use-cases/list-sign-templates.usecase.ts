import { singleSignerTemplatePermissions } from "./get-published-single-signer-template.usecase";
import { Injectable } from "@nestjs/common";
import { SignTemplateIdSchema } from "@corely/contracts";
import { type UseCaseContext } from "@corely/kernel";
import { SignAccessService } from "../services/sign-access.service";
import { SignDraftRepository } from "../ports/sign-draft.repository";

@Injectable()
export class ListSignTemplatesUseCase {
  constructor(
    private readonly drafts: SignDraftRepository,
    private readonly access: SignAccessService
  ) {}

  async execute(ctx: UseCaseContext, cursor?: string) {
    const { scope } = await this.access.authorize(ctx);
    const rows = await this.drafts.list(
      scope,
      cursor === undefined ? null : SignTemplateIdSchema.parse(cursor)
    );
    const items = rows.slice(0, 25);
    return { items, nextCursor: rows.length > 25 ? items[24].templateId : null };
  }

  async publishedSingleSigner(ctx: UseCaseContext, cursor?: string) {
    const { scope } = await this.access.authorize(ctx, undefined, singleSignerTemplatePermissions);
    const rows = await this.drafts.list(
      scope,
      cursor === undefined ? null : SignTemplateIdSchema.parse(cursor)
    );
    const page = rows.slice(0, 25);
    const published = await this.drafts.publishedVersions(
      scope,
      page.filter((template) => !template.archived).map((template) => template.templateId)
    );
    const eligible = new Map<string, { templateId: string; title: string; revisions: number[] }>();
    for (const version of published) {
      if (version.layout.roles.length !== 1) {
        continue;
      }
      const template = eligible.get(version.templateId);
      if (template) {
        template.revisions.push(version.revision);
      } else {
        eligible.set(version.templateId, {
          templateId: version.templateId,
          title: version.title,
          revisions: [version.revision],
        });
      }
    }
    return {
      items: [...eligible.values()],
      nextCursor: rows.length > 25 ? page[24].templateId : null,
    };
  }
}
