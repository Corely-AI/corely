import type { AgendaItem, SearchMeetingDecisionsQuery, TeamMeeting } from "@corely/contracts";

/** What a search needs of a meeting: its decisions, and the titles they are listed under. */
export type MeetingDecisionRecord = Pick<
  TeamMeeting,
  "id" | "workspaceId" | "title" | "startsAt" | "status" | "participantStaffIds" | "decisions"
> & { agenda: Pick<AgendaItem, "id" | "title">[] };

/** One decision entry with the meeting and agenda item it belongs to. */
export interface DecisionMatch {
  decisionId: string;
  meetingId: string;
  meetingTitle: string;
  meetingStartsAt: string;
  meetingStatus: TeamMeeting["status"];
  agendaItemId: string;
  agendaItemTitle: string;
  text: string;
  recordedByStaffId: string | null;
  recordedAt: string;
  correctsDecisionId: string | null;
  correctedByDecisionId: string | null;
}

export type DecisionFilter = Pick<
  SearchMeetingDecisionsQuery,
  "q" | "from" | "to" | "participantStaffId"
>;

/**
 * The entry that replaced each corrected one. Only the last entry of a thread holds, also in a
 * record in which one entry was corrected twice: the earlier correction gave way to the later.
 */
function replacements(decisions: TeamMeeting["decisions"]): Map<string, string> {
  const rootOf = new Map<string, string>();
  const latest = new Map<string, string>();
  const replacedBy = new Map<string, string>();
  for (const { id, correctsDecisionId } of decisions) {
    const root = (correctsDecisionId && rootOf.get(correctsDecisionId)) || id;
    rootOf.set(id, root);
    const before = latest.get(root);
    if (before) {
      replacedBy.set(before, id);
    }
    latest.set(root, id);
  }
  return replacedBy;
}

/**
 * Finds decisions in the given meetings, newest meeting first. The caller passes only meetings
 * the reader may open: this function filters by content, never by permission.
 *
 * Every word of the query must appear in the decision text, its agenda item or the meeting
 * title. A correction and the entry it corrects are separate results that point at each other.
 */
export function searchDecisions(
  meetings: readonly MeetingDecisionRecord[],
  filter: DecisionFilter
): DecisionMatch[] {
  const terms = (filter.q ?? "").toLocaleLowerCase().split(/\s+/).filter(Boolean);
  // Decisions recorded in the same millisecond keep the order in which they were recorded.
  const matches: { match: DecisionMatch; position: number }[] = [];
  for (const meeting of meetings) {
    if (
      (filter.from && meeting.startsAt < filter.from) ||
      (filter.to && meeting.startsAt >= filter.to) ||
      (filter.participantStaffId &&
        !meeting.participantStaffIds.includes(filter.participantStaffId))
    ) {
      continue;
    }
    const correctedBy = replacements(meeting.decisions);
    for (const [position, decision] of meeting.decisions.entries()) {
      const itemTitle =
        meeting.agenda.find((item) => item.id === decision.agendaItemId)?.title ?? "";
      const haystack = `${decision.text}\n${itemTitle}\n${meeting.title}`.toLocaleLowerCase();
      if (!terms.every((term) => haystack.includes(term))) {
        continue;
      }
      matches.push({
        position,
        match: {
          decisionId: decision.id,
          meetingId: meeting.id,
          meetingTitle: meeting.title,
          meetingStartsAt: meeting.startsAt,
          meetingStatus: meeting.status,
          agendaItemId: decision.agendaItemId,
          agendaItemTitle: itemTitle,
          text: decision.text,
          recordedByStaffId: decision.recordedByStaffId,
          recordedAt: decision.recordedAt,
          correctsDecisionId: decision.correctsDecisionId,
          correctedByDecisionId: correctedBy.get(decision.id) ?? null,
        },
      });
    }
  }
  return matches
    .sort(
      (left, right) =>
        right.match.meetingStartsAt.localeCompare(left.match.meetingStartsAt) ||
        right.match.meetingId.localeCompare(left.match.meetingId) ||
        right.match.recordedAt.localeCompare(left.match.recordedAt) ||
        right.position - left.position
    )
    .map((entry) => entry.match);
}
