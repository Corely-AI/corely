import type { ClockifyRegion, ClockifyUser } from "@corely/contracts";
import type { SourceEntry } from "../../domain/source-import";

export interface ClockifyCredentials {
  apiKey: string;
  clockifyWorkspaceId: string;
  region: ClockifyRegion;
}

export interface ClockifyEntriesPage {
  entries: SourceEntry[];
  /** Entries whose shape or type could not be mapped; never imported. */
  unsupported: number;
  /** Ids of unsupported entries that are still present at the source. */
  unsupportedIds: string[];
  /**
   * True only when every page was read and every returned entry was identifiable. A read that
   * is not complete never marks stored records as removed at the source.
   */
  complete: boolean;
  /** Pages requested and the largest page actually returned (effective page size). */
  pages: number;
  largestPage: number;
}

export type ClockifyFailureKind = "auth" | "rate_limited" | "unavailable" | "invalid_response";

/** Provider failure with a classified kind. 401/403 → auth; 429 → rate_limited. */
export class ClockifyRequestError extends Error {
  constructor(
    readonly kind: ClockifyFailureKind,
    readonly status: number | null
  ) {
    super(`Clockify request failed: ${kind}${status ? ` (${status})` : ""}`);
    this.name = "ClockifyRequestError";
  }
}

/** Read-only Clockify access. Implementations never write to Clockify. */
export interface ClockifyClientPort {
  listUsers(credentials: ClockifyCredentials): Promise<ClockifyUser[]>;
  listEntries(
    credentials: ClockifyCredentials,
    userId: string,
    window: { from: string; to: string }
  ): Promise<ClockifyEntriesPage>;
}

export const CLOCKIFY_CLIENT = Symbol("CLOCKIFY_CLIENT");
