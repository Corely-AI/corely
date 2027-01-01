import {
  TEAM_MEETINGS_LIMITS,
  type DraftedAction,
  type DraftedAgendaItem,
  type DraftedDecision,
  type TeamMeeting,
} from "@corely/contracts";
import { z } from "zod";

/**
 * What assistance is given to draft from, and the checks on what it returns. Assistance only
 * proposes wording: which record a draft came from is verified here, against the records that
 * were actually sent, and a draft whose source cannot be verified is dropped.
 */
export interface AgendaDraftRecord {
  /** The number the reply refers to. */
  id: number;
  kind: "agenda-item" | "action";
  /** The agenda item id or the action id in the previous meeting. */
  sourceId: string;
  text: string;
}

export interface NoteRecord {
  id: number;
  agendaItemId: string;
  title: string;
  notes: string;
}

const clip = (text: string, max: number) => (text.length > max ? text.slice(0, max) : text);
const squash = (text: string) => text.replace(/\s+/g, " ").trim();
const fold = (text: string) => squash(text).toLocaleLowerCase();

/** The unfinished agenda items and the still open follow-up tasks of the previous meeting. */
export function agendaDraftRecords(
  previous: TeamMeeting,
  openActions: ReadonlyArray<{ actionId: string; title: string }>
): AgendaDraftRecord[] {
  const unfinished = previous.agenda
    .filter((item) => item.state === "ACCEPTED" && !item.done)
    .map((item) => ({
      kind: "agenda-item" as const,
      sourceId: item.id,
      text: item.notes ? `${item.title}\n${item.notes}` : item.title,
    }));
  const open = openActions.map((action) => ({
    kind: "action" as const,
    sourceId: action.actionId,
    text: action.title,
  }));
  return [...unfinished, ...open].map((record, index) => ({ id: index + 1, ...record }));
}

/** The agenda items of a meeting that carry notes. */
export function noteRecords(meeting: TeamMeeting): NoteRecord[] {
  return meeting.agenda
    .filter((item) => item.state === "ACCEPTED" && item.notes?.trim())
    .map((item, index) => ({
      id: index + 1,
      agendaItemId: item.id,
      title: item.title,
      notes: item.notes as string,
    }));
}

function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/, "$1"));
  } catch {
    return undefined;
  }
}

const AgendaReplySchema = z.object({
  items: z.array(
    z.object({
      title: z.string(),
      notes: z.string().nullable().optional(),
      source: z.number().int(),
    })
  ),
});

/**
 * Reads a drafted agenda. Returns null for an unusable reply. An entry is dropped when it names
 * a record that was not sent, repeats an item that is already on the agenda, or repeats another
 * entry of the same draft.
 */
export function readAgendaDraft(
  raw: string,
  records: readonly AgendaDraftRecord[],
  existingTitles: readonly string[]
): DraftedAgendaItem[] | null {
  const reply = AgendaReplySchema.safeParse(parseJson(raw));
  if (!reply.success) {
    return null;
  }
  const taken = new Set(existingTitles.map(fold));
  const items: DraftedAgendaItem[] = [];
  for (const entry of reply.data.items) {
    const record = records.find((candidate) => candidate.id === entry.source);
    const title = clip(squash(entry.title), TEAM_MEETINGS_LIMITS.itemTitleMax);
    if (!record || !title || taken.has(fold(title))) {
      continue;
    }
    taken.add(fold(title));
    const notes = entry.notes?.trim();
    items.push({
      title,
      notes: notes ? clip(notes, TEAM_MEETINGS_LIMITS.draftNotesMax) : null,
      source: {
        kind: record.kind,
        id: record.sourceId,
        text: clip(squash(record.text), TEAM_MEETINGS_LIMITS.draftExcerptMax),
      },
      unconfirmed: true,
    });
    if (items.length === TEAM_MEETINGS_LIMITS.draftItemsMax) {
      break;
    }
  }
  return items;
}

const quoted = { source: z.number().int(), quote: z.string() };
const MinutesReplySchema = z.object({
  decisions: z.array(z.object({ ...quoted, text: z.string() })).default([]),
  actions: z.array(z.object({ ...quoted, title: z.string() })).default([]),
});

/**
 * Reads drafted decisions and tasks. Each must quote the note it was taken from; the quote is
 * accepted only if it occurs in that agenda item's notes, so a reader can always check a draft
 * against what was written down. Returns null for an unusable reply.
 */
export function readMinutesDraft(
  raw: string,
  records: readonly NoteRecord[]
): { decisions: DraftedDecision[]; actions: DraftedAction[] } | null {
  const reply = MinutesReplySchema.safeParse(parseJson(raw));
  if (!reply.success) {
    return null;
  }
  // The API compiles without strict null checks, so parsed fields are typed as optional.
  const sourceOf = (entry: { source?: number; quote?: string }) => {
    const record = records.find((candidate) => candidate.id === entry.source);
    const quote = squash(entry.quote ?? "");
    if (!record || !quote || !fold(record.notes).includes(fold(quote))) {
      return null;
    }
    return {
      agendaItemId: record.agendaItemId,
      agendaItemTitle: record.title,
      excerpt: clip(quote, TEAM_MEETINGS_LIMITS.draftExcerptMax),
    };
  };
  const decisions: DraftedDecision[] = [];
  const actions: DraftedAction[] = [];
  const seen = new Set<string>();
  for (const entry of reply.data.decisions) {
    const source = sourceOf(entry);
    const text = clip(entry.text.trim(), TEAM_MEETINGS_LIMITS.decisionTextMax);
    const key = `d:${source?.agendaItemId}:${fold(text)}`;
    if (
      !source ||
      !text ||
      seen.has(key) ||
      decisions.length >= TEAM_MEETINGS_LIMITS.draftItemsMax
    ) {
      continue;
    }
    seen.add(key);
    decisions.push({ agendaItemId: source.agendaItemId, text, source, unconfirmed: true });
  }
  for (const entry of reply.data.actions) {
    const source = sourceOf(entry);
    const title = clip(squash(entry.title), 240);
    const key = `a:${source?.agendaItemId}:${fold(title)}`;
    if (
      !source ||
      !title ||
      seen.has(key) ||
      actions.length >= TEAM_MEETINGS_LIMITS.draftItemsMax
    ) {
      continue;
    }
    seen.add(key);
    actions.push({ agendaItemId: source.agendaItemId, title, source, unconfirmed: true });
  }
  return { decisions, actions };
}
