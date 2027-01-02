import type { AgendaLink } from "@corely/contracts";
import type { UseCaseContext } from "@corely/kernel";

/**
 * Reads the records an agenda item points to. Knowledge and Documents own them and decide, with
 * the reader's own access, whether the link may be added or shown. Meetings stores the id only.
 * Both reads use connections of their own, so they are never called inside a transaction.
 */
export interface AgendaLinksPort {
  canRead(link: AgendaLink, ctx: UseCaseContext): Promise<boolean>;
  /** The target's title, or null when the reader may not open it or it no longer exists. */
  titleOf(link: AgendaLink, ctx: UseCaseContext): Promise<string | null>;
}

export const AGENDA_LINKS = Symbol("AGENDA_LINKS");
