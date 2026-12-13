import { Inject, Injectable } from "@nestjs/common";
import {
  SupportTicketLinkKindSchema,
  type SupportTicketLink,
  type SupportTicketLinkInput,
} from "@corely/contracts";
import { EXT_ENTITY_LINK_PORT, type ExtEntityLinkPort } from "@corely/data";
import type { TransactionContext } from "@corely/kernel";
import {
  SUPPORT_LINK_READERS,
  type SupportLinkReaders,
} from "../ports/support-ticket-repository.port";
import type { SupportAuthorization } from "./support-access.service";

const MODULE_ID = "issues";
const FROM_TYPE = "SupportTicket";
const LINK_TYPE = "support-reference";

/**
 * References from a ticket to a task or request owned by another module. Only the target id is
 * stored in `ext.entity_link`; the target is never copied, approved or completed from here, and
 * every read re-checks the viewer's access through the owning module.
 */
@Injectable()
export class SupportLinksService {
  constructor(
    @Inject(EXT_ENTITY_LINK_PORT) private readonly store: ExtEntityLinkPort,
    @Inject(SUPPORT_LINK_READERS) private readonly readers: SupportLinkReaders
  ) {}

  private key(auth: SupportAuthorization, ticketId: string) {
    return {
      tenantId: auth.scope.tenantId,
      moduleId: MODULE_ID,
      fromEntityType: FROM_TYPE,
      fromEntityId: ticketId,
      linkType: LINK_TYPE,
    };
  }

  async stored(auth: SupportAuthorization, ticketId: string, tx?: TransactionContext) {
    const rows = await this.store.list(this.key(auth, ticketId), tx);
    return rows.flatMap((row) => {
      const kind = SupportTicketLinkKindSchema.safeParse(row.toEntityType);
      return kind.success ? [{ kind: kind.data, id: row.toEntityId, linkId: row.id }] : [];
    });
  }

  canRead(auth: SupportAuthorization, link: SupportTicketLinkInput): Promise<boolean> {
    const reader = this.readers[link.kind];
    return reader
      ? reader.canRead(link.id, { ...auth.scope, userId: auth.userId })
      : Promise.resolve(false);
  }

  async list(auth: SupportAuthorization, ticketId: string): Promise<SupportTicketLink[]> {
    const links = await this.stored(auth, ticketId);
    return Promise.all(
      links.map(async (link) =>
        (await this.canRead(auth, link))
          ? { ...link, status: "available" as const }
          : { kind: link.kind, linkId: link.linkId, status: "unavailable" as const }
      )
    );
  }

  async add(
    auth: SupportAuthorization,
    ticketId: string,
    link: SupportTicketLinkInput,
    tx: TransactionContext
  ) {
    return this.store.create(
      {
        ...this.key(auth, ticketId),
        toEntityType: link.kind,
        toEntityId: link.id,
        metadata: { workspaceId: auth.scope.workspaceId, createdByUserId: auth.userId },
      },
      tx
    );
  }

  async remove(
    auth: SupportAuthorization,
    ticketId: string,
    link: SupportTicketLinkInput,
    tx: TransactionContext
  ) {
    await this.store.delete(
      {
        ...this.key(auth, ticketId),
        toEntityType: link.kind,
        toEntityId: link.id,
      },
      tx
    );
  }
}
