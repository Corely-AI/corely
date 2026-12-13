import type { UseCaseContext } from "@corely/kernel";

/**
 * Checks an optional link from a handover to an equipment request. The link is a reference for
 * readers; an approved request is not evidence that the item was delivered.
 */
export interface EquipmentRequestLinksPort {
  /** True when the caller may read the request and it is an equipment request. */
  isLinkable(requestId: string, ctx: UseCaseContext): Promise<boolean>;
}

export const EQUIPMENT_REQUEST_LINKS = Symbol("EQUIPMENT_REQUEST_LINKS");
