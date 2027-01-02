import type { TeamMeeting } from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";
import type { MeetingDecisionRecord } from "../../domain/decision-search";

/** Trusted tenant/workspace scope resolved from the authenticated request context. */
export interface TeamMeetingsScope {
  tenantId: string;
  workspaceId: string;
}

/** What a replayed command returns: the referenced meeting, read again without re-executing. */
export type TeamMeetingsResultReference = { kind: "meeting"; id: string };

export interface TeamMeetingsReplay {
  fingerprint: string;
  reference: TeamMeetingsResultReference;
}

/** What a list shows of a meeting. Its contents are counted, not loaded: they can be long. */
export type TeamMeetingOverview = Omit<
  TeamMeeting,
  "agenda" | "decisions" | "actions" | "minutes"
> & {
  agendaItemCount: number;
  openAgendaItemCount: number;
  decisionCount: number;
  actionCount: number;
};

/**
 * Persistence for meeting records and command replays. Every write must run inside
 * `transaction`, which serializes all meeting writers of a workspace.
 */
export interface TeamMeetingsRepositoryPort {
  transaction<T>(
    scope: TeamMeetingsScope,
    work: (tx: TransactionContext) => Promise<T>
  ): Promise<T>;

  listOverviews(scope: TeamMeetingsScope): Promise<TeamMeetingOverview[]>;
  /** The meetings with at least one decision. */
  listDecisionRecords(scope: TeamMeetingsScope): Promise<MeetingDecisionRecord[]>;
  countMeetings(scope: TeamMeetingsScope, tx?: TransactionContext): Promise<number>;
  getMeeting(
    scope: TeamMeetingsScope,
    id: string,
    tx?: TransactionContext
  ): Promise<TeamMeeting | null>;
  saveMeeting(
    scope: TeamMeetingsScope,
    meeting: TeamMeeting,
    tx: TransactionContext
  ): Promise<void>;

  deleteMeeting(scope: TeamMeetingsScope, id: string, tx: TransactionContext): Promise<void>;

  getReplay(
    scope: TeamMeetingsScope,
    key: string,
    tx: TransactionContext
  ): Promise<TeamMeetingsReplay | null>;
  saveReplay(
    scope: TeamMeetingsScope,
    key: string,
    replay: TeamMeetingsReplay,
    tx: TransactionContext
  ): Promise<void>;
}

export const TEAM_MEETINGS_REPOSITORY = Symbol("TEAM_MEETINGS_REPOSITORY");
