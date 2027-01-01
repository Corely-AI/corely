import type { SearchMeetingDecisionsQuery, TeamMeeting } from "@corely/contracts";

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
 * Finds decisions in the given meetings, newest meeting first. The caller passes only meetings
 * the reader may open: this function filters by content, never by permission.
 *
 * Every word of the query must appear in the decision text, its agenda item or the meeting
 * title. A correction and the entry it corrects are separate results that point at each other.
 */
export function searchDecisions(
  meetings: readonly TeamMeeting[],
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
    const correctedBy = new Map<string, string>();
    for (const decision of meeting.decisions) {
      if (decision.correctsDecisionId) {
        correctedBy.set(decision.correctsDecisionId, decision.id);
      }
    }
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
