import {
  TEAM_MEETINGS_LIMITS,
  type AddAgendaItem,
  type AgendaItem,
  type CopyTeamMeeting,
  type CreateTeamMeeting,
  type TeamMeeting,
  type UpdateAgendaItem,
  type UpdateTeamMeeting,
} from "@corely/contracts";
import { TeamMeetingsRuleViolation } from "./team-meetings-rule-violation";

/** Who acts on a meeting: their staff profile, if any, and whether they manage all meetings. */
export interface MeetingActor {
  userId: string;
  staffId: string | null;
  canManage: boolean;
}

type MeetingFields = Pick<
  CreateTeamMeeting,
  "title" | "startsAt" | "durationMinutes" | "organizerStaffId" | "participantStaffIds"
>;

export const isParticipant = (
  meeting: Pick<TeamMeeting, "participantStaffIds">,
  staffId: string | null
) => staffId !== null && meeting.participantStaffIds.includes(staffId);

/** Participants and managers read a meeting; nobody else learns that it exists. */
export const canReadMeeting = (
  meeting: Pick<TeamMeeting, "participantStaffIds">,
  actor: MeetingActor
) => actor.canManage || isParticipant(meeting, actor.staffId);

/** The organizer and managers change details, participants and the agenda. */
export const canEditMeeting = (meeting: TeamMeeting, actor: MeetingActor) =>
  actor.canManage || (actor.staffId !== null && actor.staffId === meeting.organizerStaffId);

/** A participant may still change or withdraw their own suggestion until it is accepted. */
export const canEditAgendaItem = (meeting: TeamMeeting, item: AgendaItem, actor: MeetingActor) =>
  canEditMeeting(meeting, actor) ||
  (item.state === "PROPOSED" &&
    item.addedByStaffId === actor.staffId &&
    isParticipant(meeting, actor.staffId));

function requireEditor(meeting: TeamMeeting, actor: MeetingActor) {
  if (!canEditMeeting(meeting, actor)) {
    throw new TeamMeetingsRuleViolation(
      "NOT_ALLOWED",
      "Only the organizer or a meeting manager can change this meeting"
    );
  }
}

/** A person organizes their own meetings; naming someone else is up to a manager. */
function requireOrganizerChoice(actor: MeetingActor) {
  if (!actor.canManage) {
    throw new TeamMeetingsRuleViolation(
      "ORGANIZER_REQUIRED",
      "Only a meeting manager can name another organizer"
    );
  }
}

/** The organizer always attends, and is listed first. */
function participantsOf(input: MeetingFields): string[] {
  const participants = [
    input.organizerStaffId,
    ...input.participantStaffIds.filter((id) => id !== input.organizerStaffId),
  ];
  if (participants.length > TEAM_MEETINGS_LIMITS.participantsPerMeeting) {
    throw new TeamMeetingsRuleViolation(
      "PARTICIPANT_LIMIT_EXCEEDED",
      `A meeting has at most ${TEAM_MEETINGS_LIMITS.participantsPerMeeting} participants`
    );
  }
  return participants;
}

function requireOwnerAttends(participants: readonly string[], ownerStaffId: string | null) {
  if (ownerStaffId !== null && !participants.includes(ownerStaffId)) {
    throw new TeamMeetingsRuleViolation(
      "OWNER_NOT_PARTICIPANT",
      "An agenda item can only be led by a participant of the meeting"
    );
  }
}

export function createMeeting(
  input: MeetingFields,
  actor: MeetingActor,
  seed: {
    id: string;
    workspaceId: string;
    now: string;
    agenda?: AgendaItem[];
    previousMeetingId?: string;
  }
): TeamMeeting {
  if (actor.staffId !== input.organizerStaffId) {
    requireOrganizerChoice(actor);
  }
  return {
    id: seed.id,
    workspaceId: seed.workspaceId,
    version: 1,
    title: input.title,
    startsAt: input.startsAt,
    durationMinutes: input.durationMinutes,
    organizerStaffId: input.organizerStaffId,
    participantStaffIds: participantsOf(input),
    agenda: seed.agenda ?? [],
    previousMeetingId: seed.previousMeetingId ?? null,
    createdByUserId: actor.userId,
    createdAt: seed.now,
    updatedAt: seed.now,
  };
}

const bump = (meeting: TeamMeeting, changes: Partial<TeamMeeting>, now: string): TeamMeeting => ({
  ...meeting,
  ...changes,
  version: meeting.version + 1,
  updatedAt: now,
});

/** Returns the same object when nothing changed, so no version is spent. */
export function updateMeeting(
  meeting: TeamMeeting,
  input: Omit<UpdateTeamMeeting, "expectedVersion">,
  actor: MeetingActor,
  now: string
): TeamMeeting {
  requireEditor(meeting, actor);
  if (input.organizerStaffId !== meeting.organizerStaffId) {
    requireOrganizerChoice(actor);
  }
  const participantStaffIds = participantsOf(input);
  const unchanged =
    meeting.title === input.title &&
    meeting.startsAt === input.startsAt &&
    meeting.durationMinutes === input.durationMinutes &&
    meeting.organizerStaffId === input.organizerStaffId &&
    meeting.participantStaffIds.length === participantStaffIds.length &&
    meeting.participantStaffIds.every((id, index) => id === participantStaffIds[index]);
  if (unchanged) {
    return meeting;
  }
  return bump(
    meeting,
    {
      title: input.title,
      startsAt: input.startsAt,
      durationMinutes: input.durationMinutes,
      organizerStaffId: input.organizerStaffId,
      participantStaffIds,
      // Someone who no longer attends cannot lead an item.
      agenda: meeting.agenda.map((item) =>
        item.ownerStaffId !== null && !participantStaffIds.includes(item.ownerStaffId)
          ? { ...item, ownerStaffId: null }
          : item
      ),
    },
    now
  );
}

/** The organizer's items are on the agenda at once; a participant's wait as suggestions. */
export function addAgendaItem(
  meeting: TeamMeeting,
  input: AddAgendaItem,
  actor: MeetingActor,
  seed: { id: string; now: string }
): TeamMeeting {
  if (!canReadMeeting(meeting, actor)) {
    throw new TeamMeetingsRuleViolation("NOT_ALLOWED", "Only participants can suggest items");
  }
  if (meeting.agenda.length >= TEAM_MEETINGS_LIMITS.agendaItemsPerMeeting) {
    throw new TeamMeetingsRuleViolation(
      "AGENDA_LIMIT_EXCEEDED",
      `An agenda has at most ${TEAM_MEETINGS_LIMITS.agendaItemsPerMeeting} items`
    );
  }
  requireOwnerAttends(meeting.participantStaffIds, input.ownerStaffId);
  const item: AgendaItem = {
    id: seed.id,
    title: input.title,
    ownerStaffId: input.ownerStaffId,
    notes: input.notes,
    link: input.link,
    state: canEditMeeting(meeting, actor) ? "ACCEPTED" : "PROPOSED",
    done: false,
    addedByStaffId: actor.staffId,
    createdAt: seed.now,
  };
  return bump(meeting, { agenda: [...meeting.agenda, item] }, seed.now);
}

export function findAgendaItem(meeting: TeamMeeting, itemId: string): AgendaItem {
  const item = meeting.agenda.find((entry) => entry.id === itemId);
  if (!item) {
    throw new TeamMeetingsRuleViolation("AGENDA_ITEM_NOT_FOUND", "Agenda item not found");
  }
  return item;
}

function requireItemEditor(meeting: TeamMeeting, item: AgendaItem, actor: MeetingActor) {
  if (!canEditAgendaItem(meeting, item, actor)) {
    throw new TeamMeetingsRuleViolation(
      "NOT_ALLOWED",
      "Only the organizer can change an item that is on the agenda"
    );
  }
}

const replaceItem = (meeting: TeamMeeting, next: AgendaItem) =>
  meeting.agenda.map((item) => (item.id === next.id ? next : item));

export function updateAgendaItem(
  meeting: TeamMeeting,
  itemId: string,
  input: Omit<UpdateAgendaItem, "expectedVersion">,
  actor: MeetingActor,
  now: string
): TeamMeeting {
  const item = findAgendaItem(meeting, itemId);
  requireItemEditor(meeting, item, actor);
  requireOwnerAttends(meeting.participantStaffIds, input.ownerStaffId);
  if (input.done && item.state !== "ACCEPTED") {
    throw new TeamMeetingsRuleViolation(
      "AGENDA_ITEM_NOT_ACCEPTED",
      "Accept the suggestion before marking it as finished"
    );
  }
  // A link that is left out stays as it is stored; `null` removes it.
  const link = input.link === undefined ? item.link : input.link;
  const unchanged =
    item.title === input.title &&
    item.ownerStaffId === input.ownerStaffId &&
    item.notes === input.notes &&
    item.done === input.done &&
    item.link?.kind === link?.kind &&
    item.link?.id === link?.id;
  if (unchanged) {
    return meeting;
  }
  return bump(meeting, { agenda: replaceItem(meeting, { ...item, ...input, link }) }, now);
}

export function acceptAgendaItem(
  meeting: TeamMeeting,
  itemId: string,
  actor: MeetingActor,
  now: string
): TeamMeeting {
  requireEditor(meeting, actor);
  const item = findAgendaItem(meeting, itemId);
  if (item.state === "ACCEPTED") {
    throw new TeamMeetingsRuleViolation(
      "AGENDA_ITEM_ALREADY_ACCEPTED",
      "This item is already on the agenda"
    );
  }
  return bump(meeting, { agenda: replaceItem(meeting, { ...item, state: "ACCEPTED" }) }, now);
}

export function removeAgendaItem(
  meeting: TeamMeeting,
  itemId: string,
  actor: MeetingActor,
  now: string
): TeamMeeting {
  const item = findAgendaItem(meeting, itemId);
  requireItemEditor(meeting, item, actor);
  return bump(meeting, { agenda: meeting.agenda.filter((entry) => entry.id !== itemId) }, now);
}

/** `itemIds` must name every current item exactly once. */
export function reorderAgenda(
  meeting: TeamMeeting,
  itemIds: readonly string[],
  actor: MeetingActor,
  now: string
): TeamMeeting {
  requireEditor(meeting, actor);
  const byId = new Map(meeting.agenda.map((item) => [item.id, item]));
  const complete =
    itemIds.length === byId.size &&
    new Set(itemIds).size === itemIds.length &&
    itemIds.every((id) => byId.has(id));
  if (!complete) {
    throw new TeamMeetingsRuleViolation(
      "AGENDA_ORDER_MISMATCH",
      "The agenda changed. Reload it before changing the order."
    );
  }
  if (itemIds.every((id, index) => meeting.agenda[index]?.id === id)) {
    return meeting;
  }
  return bump(meeting, { agenda: itemIds.map((id) => byId.get(id) as AgendaItem) }, now);
}

/**
 * The next meeting of a series: the same organizer and participants, and every item that was not
 * finished. Finished items, and anything recorded about the earlier meeting, stay behind.
 */
export function copyMeeting(
  source: TeamMeeting,
  input: CopyTeamMeeting,
  actor: MeetingActor,
  seed: {
    id: string;
    now: string;
    newItemId: () => string;
    activeStaffIds: ReadonlySet<string>;
  }
): TeamMeeting {
  requireEditor(source, actor);
  const isActive = (staffId: string | null): staffId is string =>
    staffId !== null && seed.activeStaffIds.has(staffId);
  // An archived organizer cannot take on another meeting: whoever starts it organizes it.
  const organizerStaffId = [source.organizerStaffId, actor.staffId].find(isActive);
  if (!organizerStaffId) {
    throw new TeamMeetingsRuleViolation(
      "STAFF_UNAVAILABLE",
      "The organizer is no longer active; create the next meeting with another organizer"
    );
  }
  const participantStaffIds = source.participantStaffIds.filter(isActive);
  return createMeeting(
    {
      title: input.title ?? source.title,
      startsAt: input.startsAt,
      durationMinutes: source.durationMinutes,
      organizerStaffId,
      participantStaffIds,
    },
    // Copying keeps the organizer, so the organizer rule is the source's edit rule above.
    { ...actor, canManage: true },
    {
      id: seed.id,
      workspaceId: source.workspaceId,
      now: seed.now,
      previousMeetingId: source.id,
      agenda: source.agenda
        .filter((item) => !item.done)
        .map((item) => ({
          ...item,
          id: seed.newItemId(),
          ownerStaffId: isActive(item.ownerStaffId) ? item.ownerStaffId : null,
          createdAt: seed.now,
        })),
    }
  );
}

/** Whether the meeting is over at `now`; a meeting without a length counts as one hour. */
export function hasEnded(meeting: Pick<TeamMeeting, "startsAt" | "durationMinutes">, now: Date) {
  const end = Date.parse(meeting.startsAt) + (meeting.durationMinutes ?? 60) * 60_000;
  return end < now.getTime();
}
