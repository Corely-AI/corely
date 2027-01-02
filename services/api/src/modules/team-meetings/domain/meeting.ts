import {
  TEAM_MEETINGS_LIMITS,
  type AddAgendaItem,
  type AgendaItem,
  type CopyTeamMeeting,
  type CreateTeamMeeting,
  type LinkMeetingAction,
  type RecordDecision,
  type MeetingAction,
  type MeetingDecision,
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

/** A closed meeting is a record: its details, agenda and decisions no longer change. */
function requireOpen(meeting: TeamMeeting) {
  if (meeting.status === "CLOSED") {
    throw new TeamMeetingsRuleViolation(
      "MEETING_CLOSED",
      "This meeting is closed and can no longer be changed"
    );
  }
}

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
    status: "OPEN",
    closedAt: null,
    decisions: [],
    actions: [],
    minutes: [],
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
  requireOpen(meeting);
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
  requireOpen(meeting);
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
  requireOpen(meeting);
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
  requireOpen(meeting);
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
  requireOpen(meeting);
  const decisions = meeting.decisions.filter((decision) => decision.agendaItemId === itemId);
  const referenced =
    decisions.length > 0 ||
    meeting.actions.some(
      (action) =>
        action.agendaItemId === itemId ||
        decisions.some((decision) => decision.id === action.decisionId)
    );
  if (referenced) {
    throw new TeamMeetingsRuleViolation(
      "AGENDA_ITEM_HAS_RECORDS",
      "This item has decisions or follow-up tasks and stays on the agenda"
    );
  }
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
  requireOpen(meeting);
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

function requireReader(meeting: TeamMeeting, actor: MeetingActor) {
  if (!canReadMeeting(meeting, actor)) {
    throw new TeamMeetingsRuleViolation("NOT_ALLOWED", "Only participants can record this");
  }
}

export function findDecision(meeting: TeamMeeting, decisionId: string): MeetingDecision {
  const decision = meeting.decisions.find((entry) => entry.id === decisionId);
  if (!decision) {
    throw new TeamMeetingsRuleViolation("DECISION_NOT_FOUND", "Decision not found");
  }
  return decision;
}

/** The person who recorded a decision, the organizer and managers, while the meeting is open. */
export const canEditDecision = (
  meeting: TeamMeeting,
  decision: MeetingDecision,
  actor: MeetingActor
) =>
  meeting.status === "OPEN" &&
  (canEditMeeting(meeting, actor) ||
    (decision.recordedByUserId === actor.userId && canReadMeeting(meeting, actor)));

function appendDecision(
  meeting: TeamMeeting,
  fields: Pick<MeetingDecision, "agendaItemId" | "text" | "correctsDecisionId">,
  actor: MeetingActor,
  seed: { id: string; now: string }
): TeamMeeting {
  if (meeting.decisions.length >= TEAM_MEETINGS_LIMITS.decisionsPerMeeting) {
    throw new TeamMeetingsRuleViolation(
      "DECISION_LIMIT_EXCEEDED",
      `A meeting keeps at most ${TEAM_MEETINGS_LIMITS.decisionsPerMeeting} decisions`
    );
  }
  const decision: MeetingDecision = {
    id: seed.id,
    ...fields,
    recordedByStaffId: actor.staffId,
    recordedByUserId: actor.userId,
    recordedAt: seed.now,
    updatedAt: seed.now,
  };
  return bump(meeting, { decisions: [...meeting.decisions, decision] }, seed.now);
}

/** A suggestion is not on the agenda yet, so nothing can be recorded about it. */
function requireAccepted(item: AgendaItem) {
  if (item.state !== "ACCEPTED") {
    throw new TeamMeetingsRuleViolation(
      "AGENDA_ITEM_NOT_ACCEPTED",
      "Accept this suggestion before recording anything about it"
    );
  }
}

/** Any participant writes down what was decided about an accepted agenda item. */
export function recordDecision(
  meeting: TeamMeeting,
  input: RecordDecision,
  actor: MeetingActor,
  seed: { id: string; now: string }
): TeamMeeting {
  requireReader(meeting, actor);
  requireOpen(meeting);
  requireAccepted(findAgendaItem(meeting, input.agendaItemId));
  return appendDecision(
    meeting,
    { agendaItemId: input.agendaItemId, text: input.text, correctsDecisionId: null },
    actor,
    seed
  );
}

export function updateDecision(
  meeting: TeamMeeting,
  decisionId: string,
  text: string,
  actor: MeetingActor,
  now: string
): TeamMeeting {
  const decision = findDecision(meeting, decisionId);
  requireOpen(meeting);
  if (!canEditDecision(meeting, decision, actor)) {
    throw new TeamMeetingsRuleViolation(
      "NOT_ALLOWED",
      "Only the person who recorded a decision or the organizer can change it"
    );
  }
  if (decision.text === text) {
    return meeting;
  }
  return bump(
    meeting,
    {
      decisions: meeting.decisions.map((entry) =>
        entry.id === decisionId ? { ...entry, text, updatedAt: now } : entry
      ),
    },
    now
  );
}

/**
 * After closing, the record is corrected by adding to it: a new entry names the decision it
 * corrects. The original is never rewritten or removed.
 */
export function correctDecision(
  meeting: TeamMeeting,
  decisionId: string,
  text: string,
  actor: MeetingActor,
  seed: { id: string; now: string }
): TeamMeeting {
  requireReader(meeting, actor);
  const original = findDecision(meeting, decisionId);
  if (meeting.status !== "CLOSED") {
    throw new TeamMeetingsRuleViolation(
      "MEETING_NOT_CLOSED",
      "This meeting is still open: change the decision instead of correcting it"
    );
  }
  // Two corrections of one entry would leave open which of them holds.
  if (meeting.decisions.some((entry) => entry.correctsDecisionId === original.id)) {
    throw new TeamMeetingsRuleViolation(
      "DECISION_ALREADY_CORRECTED",
      "This entry was already corrected: correct the latest entry instead"
    );
  }
  return appendDecision(
    meeting,
    { agendaItemId: original.agendaItemId, text, correctsDecisionId: original.id },
    actor,
    seed
  );
}

export function closeMeeting(meeting: TeamMeeting, actor: MeetingActor, now: string): TeamMeeting {
  requireEditor(meeting, actor);
  requireOpen(meeting);
  return bump(meeting, { status: "CLOSED", closedAt: now }, now);
}

/** The organizer and managers may delete a meeting, open or closed. */
export function requireDeletable(meeting: TeamMeeting, actor: MeetingActor) {
  requireEditor(meeting, actor);
}

/**
 * Links a task in Tasks to the agenda item or decision it follows up on. Allowed on a closed
 * meeting too: follow-up is usually agreed at the end or afterwards, and it adds a link without
 * changing what was recorded.
 */
export function addAction(
  meeting: TeamMeeting,
  input: LinkMeetingAction,
  actor: MeetingActor,
  seed: { id: string; now: string }
): TeamMeeting {
  requireReader(meeting, actor);
  if (meeting.actions.length >= TEAM_MEETINGS_LIMITS.actionsPerMeeting) {
    throw new TeamMeetingsRuleViolation(
      "ACTION_LIMIT_EXCEEDED",
      `A meeting keeps at most ${TEAM_MEETINGS_LIMITS.actionsPerMeeting} follow-up tasks`
    );
  }
  requireActionOrigin(meeting, input);
  if (meeting.actions.some((action) => action.taskId === input.taskId)) {
    throw new TeamMeetingsRuleViolation(
      "ACTION_ALREADY_LINKED",
      "This task is already linked to the meeting"
    );
  }
  const action: MeetingAction = {
    id: seed.id,
    taskId: input.taskId,
    agendaItemId: input.agendaItemId,
    decisionId: input.decisionId,
    createdByStaffId: actor.staffId,
    createdByUserId: actor.userId,
    createdAt: seed.now,
  };
  return bump(meeting, { actions: [...meeting.actions, action] }, seed.now);
}

/** An action names an accepted agenda item or a decision of this meeting. */
export function requireActionOrigin(
  meeting: TeamMeeting,
  origin: Pick<LinkMeetingAction, "agendaItemId" | "decisionId">
) {
  const item = meeting.agenda.find((entry) => entry.id === origin.agendaItemId);
  const found = origin.decisionId
    ? meeting.decisions.some((decision) => decision.id === origin.decisionId)
    : Boolean(item);
  if (!origin.decisionId && item) {
    requireAccepted(item);
  }
  if (!found) {
    throw new TeamMeetingsRuleViolation(
      "ACTION_ORIGIN_NOT_FOUND",
      "The agenda item or decision this action comes from no longer exists"
    );
  }
}

/** Whether the meeting is over at `now`; a meeting without a length counts as one hour. */
export function hasEnded(meeting: Pick<TeamMeeting, "startsAt" | "durationMinutes">, now: Date) {
  const end = Date.parse(meeting.startsAt) + (meeting.durationMinutes ?? 60) * 60_000;
  return end < now.getTime();
}

/** Whether this person may send minutes: the organizer or a manager, once the record is fixed. */
export function canSendMinutes(meeting: TeamMeeting, actor: MeetingActor): boolean {
  return meeting.status === "CLOSED" && canEditMeeting(meeting, actor);
}

/**
 * Records minutes that are being sent. The meeting must be closed, so the text a person approved
 * describes a record that can no longer change underneath it. Each sending is kept; none is
 * replaced.
 */
export function recordMinutes(
  meeting: TeamMeeting,
  input: { text: string; recipientStaffIds: readonly string[] },
  actor: MeetingActor,
  seed: { id: string; now: string }
): TeamMeeting {
  requireEditor(meeting, actor);
  if (meeting.status !== "CLOSED") {
    throw new TeamMeetingsRuleViolation(
      "MEETING_NOT_CLOSED",
      "Close the meeting before sending its minutes"
    );
  }
  if (meeting.minutes.length >= TEAM_MEETINGS_LIMITS.minutesPerMeeting) {
    throw new TeamMeetingsRuleViolation(
      "MINUTES_LIMIT_EXCEEDED",
      "The minutes of this meeting were sent too often"
    );
  }
  const outsiders = input.recipientStaffIds.filter(
    (staffId) => !meeting.participantStaffIds.includes(staffId)
  );
  if (outsiders.length || !input.recipientStaffIds.length) {
    throw new TeamMeetingsRuleViolation(
      "NO_MINUTES_RECIPIENTS",
      outsiders.length
        ? "Minutes go only to participants of the meeting"
        : "No participant of this meeting can be notified"
    );
  }
  return bump(
    meeting,
    {
      minutes: [
        ...meeting.minutes,
        {
          id: seed.id,
          text: input.text,
          sentAt: seed.now,
          sentByStaffId: actor.staffId,
          sentByUserId: actor.userId,
          recipientStaffIds: [...input.recipientStaffIds],
        },
      ],
    },
    seed.now
  );
}
