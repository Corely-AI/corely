import { ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { AgendaLink } from "@corely/contracts";
import { isOk, type TransactionContext, type UseCaseContext } from "@corely/kernel";
import { DocumentsApplication } from "../../documents/public";
import { GetWorkspacePermissionsUseCase } from "../../identity/public";
import { PUBLISHED_PROCEDURES, type PublishedProcedureReader } from "../../knowledge/public";
import type { AgendaLinksPort } from "../application/ports/agenda-links.port";

/** The permission the Documents endpoints themselves require for reading a document. */
const DOCUMENTS_READ = "documents.read";

/**
 * Checks agenda links with the owners' own rules. A procedure is readable when Knowledge lets
 * this reader open its published version. A document is readable when the reader holds
 * `documents.read` and Documents returns it for the tenant; Documents never returns a restricted
 * document (personnel, equipment, finance and other private files) through this path.
 */
@Injectable()
export class AgendaLinksAdapter implements AgendaLinksPort {
  constructor(
    @Inject(PUBLISHED_PROCEDURES) private readonly procedures: PublishedProcedureReader,
    private readonly documents: DocumentsApplication,
    private readonly permissions: GetWorkspacePermissionsUseCase
  ) {}

  async canRead(link: AgendaLink, ctx: UseCaseContext, tx?: TransactionContext): Promise<boolean> {
    if (link.kind === "procedure") {
      return this.procedures.canRead(link.id, ctx, tx);
    }
    return (await this.documentTitle(link.id, ctx, tx)) !== null;
  }

  async titleOf(link: AgendaLink, ctx: UseCaseContext): Promise<string | null> {
    if (link.kind === "document") {
      return this.documentTitle(link.id, ctx);
    }
    try {
      return (await this.procedures.previewPublished(link.id, ctx)).title;
    } catch (error) {
      if (error instanceof ForbiddenException || error instanceof NotFoundException) {
        return null;
      }
      throw error;
    }
  }

  private async mayReadDocuments(ctx: UseCaseContext, tx?: TransactionContext): Promise<boolean> {
    const { permissions } = await this.permissions.execute(ctx, tx);
    return (
      !permissions.denied?.includes(DOCUMENTS_READ) &&
      Boolean(permissions.allowAll || permissions.allowed?.includes(DOCUMENTS_READ))
    );
  }

  private async documentTitle(
    id: string,
    ctx: UseCaseContext,
    tx?: TransactionContext
  ): Promise<string | null> {
    if (!(await this.mayReadDocuments(ctx, tx))) {
      return null;
    }
    const result = await this.documents.getDocument.execute({ documentId: id }, ctx);
    return isOk(result) ? (result.value.document.title ?? "") : null;
  }
}
