import {
  SHIFTS_LIMITS,
  type PlannedShift,
  type RosterPeriod,
  type ShiftTemplate,
  type ShiftTemplateEntryInput,
} from "@corely/contracts";
import { planShift, type RosterChangeContext } from "./roster-period";
import { civilWeekday, eachCivilDate } from "./shift-interval";
import { ShiftsRuleViolation } from "./shifts-rule-violation";

export interface ShiftTemplateFields {
  name: string;
  entries: readonly ShiftTemplateEntryInput[];
}

function entriesOf(fields: ShiftTemplateFields, newId: () => string) {
  if (fields.entries.length < 1 || fields.entries.length > SHIFTS_LIMITS.templateEntries) {
    throw new ShiftsRuleViolation(
      "LIMIT_EXCEEDED",
      `A template has 1–${SHIFTS_LIMITS.templateEntries} entries`
    );
  }
  return fields.entries.map((entry) => {
    if (entry.startTime === entry.endTime) {
      throw new ShiftsRuleViolation("INVALID_INTERVAL", "Start and end times must differ");
    }
    return { id: newId(), ...entry };
  });
}

export function createShiftTemplate(
  fields: ShiftTemplateFields,
  context: RosterChangeContext
): ShiftTemplate {
  return {
    id: context.newId(),
    name: fields.name,
    version: 1,
    entries: entriesOf(fields, context.newId),
    createdAt: context.now,
    updatedAt: context.now,
    archivedAt: null,
  };
}

function assertTemplateActive(template: ShiftTemplate) {
  if (template.archivedAt) {
    throw new ShiftsRuleViolation("TEMPLATE_ARCHIVED", "Archived templates cannot be used");
  }
}

export function updateShiftTemplate(
  template: ShiftTemplate,
  fields: ShiftTemplateFields,
  context: RosterChangeContext
): ShiftTemplate {
  assertTemplateActive(template);
  return {
    ...template,
    name: fields.name,
    entries: entriesOf(fields, context.newId),
    version: template.version + 1,
    updatedAt: context.now,
  };
}

export function archiveShiftTemplate(template: ShiftTemplate, now: string): ShiftTemplate {
  assertTemplateActive(template);
  return { ...template, version: template.version + 1, updatedAt: now, archivedAt: now };
}

/**
 * Open shifts produced by applying a template to every civil day of a period, in the period's
 * timezone. A template time that does not exist on a DST-change day rejects the whole application.
 */
export function expandShiftTemplate(
  template: ShiftTemplate,
  period: Pick<RosterPeriod, "timezone" | "startDate" | "endDate">,
  newId: () => string
): PlannedShift[] {
  assertTemplateActive(template);
  const shifts: PlannedShift[] = [];
  for (const date of eachCivilDate(period.startDate, period.endDate)) {
    const weekday = civilWeekday(date);
    for (const entry of template.entries.filter((candidate) => candidate.dayOfWeek === weekday)) {
      for (let seat = 0; seat < entry.headcount; seat += 1) {
        shifts.push(
          planShift(
            period,
            {
              date,
              startTime: entry.startTime,
              endTime: entry.endTime,
              label: entry.label,
              staffId: null,
              note: null,
            },
            newId()
          )
        );
        if (shifts.length > SHIFTS_LIMITS.shiftsPerPeriod) {
          throw new ShiftsRuleViolation(
            "LIMIT_EXCEEDED",
            `A roster period holds at most ${SHIFTS_LIMITS.shiftsPerPeriod} shifts`
          );
        }
      }
    }
  }
  return shifts;
}
