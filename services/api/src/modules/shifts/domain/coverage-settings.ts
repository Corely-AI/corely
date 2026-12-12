import {
  SHIFTS_COVERAGE_LIMITS,
  type CoverageRequirement,
  type RosterPeriod,
  type ShiftEligibility,
} from "@corely/contracts";
import { assertRosterEditable } from "./roster-period";
import { labelKey } from "./shift-conflicts";
import { deriveShiftInterval } from "./shift-interval";
import { ShiftsRuleViolation } from "./shifts-rule-violation";

/** Normalized manager input for one coverage requirement. */
export interface CoverageRequirementFields {
  id?: string;
  date: string;
  startTime: string;
  endTime: string;
  label: string;
  required: number;
}

/**
 * Validates requirements against the period and derives their real, DST-aware intervals.
 * Requirements start on a civil day inside the period; nonexistent local times are rejected.
 */
export function planCoverageRequirements(
  period: Pick<RosterPeriod, "timezone" | "startDate" | "endDate">,
  inputs: readonly CoverageRequirementFields[],
  newId: () => string
): CoverageRequirement[] {
  if (inputs.length > SHIFTS_COVERAGE_LIMITS.requirementsPerPeriod) {
    throw new ShiftsRuleViolation(
      "LIMIT_EXCEEDED",
      `A roster period holds at most ${SHIFTS_COVERAGE_LIMITS.requirementsPerPeriod} coverage requirements`
    );
  }
  const ids = new Set<string>();
  const requirements = inputs.map((input) => {
    if (input.date < period.startDate || input.date > period.endDate) {
      throw new ShiftsRuleViolation(
        "COVERAGE_INVALID",
        "A coverage requirement must start on a day inside the roster period"
      );
    }
    const id = input.id ?? newId();
    if (ids.has(id)) {
      throw new ShiftsRuleViolation("COVERAGE_INVALID", "Coverage requirement ids must be unique");
    }
    ids.add(id);
    const interval = deriveShiftInterval(input, period.timezone);
    return {
      id,
      date: input.date,
      startTime: input.startTime,
      endTime: input.endTime,
      startsAt: interval.startsAt,
      endsAt: interval.endsAt,
      label: input.label.trim(),
      required: input.required,
    };
  });
  return requirements.sort(
    (first, second) =>
      first.startsAt.localeCompare(second.startsAt) ||
      labelKey(first.label).localeCompare(labelKey(second.label)) ||
      first.id.localeCompare(second.id)
  );
}

/** Trimmed labels, unique per label key, de-duplicated and sorted staff references. */
export function normalizeEligibility(entries: readonly ShiftEligibility[]): ShiftEligibility[] {
  const seen = new Set<string>();
  return entries
    .map((entry) => {
      const key = labelKey(entry.label);
      if (seen.has(key)) {
        throw new ShiftsRuleViolation("COVERAGE_INVALID", "Each label may appear only once");
      }
      seen.add(key);
      return {
        label: entry.label.trim(),
        staffIds: [...new Set(entry.staffIds.map((id) => id.trim()))].sort(),
      };
    })
    .sort((first, second) => labelKey(first.label).localeCompare(labelKey(second.label)));
}

/**
 * Coverage settings are planning inputs, not part of a publication: they advance the draft
 * version (so stale editors must reload) without creating unpublished roster changes.
 */
export function setCoverageRequirements(
  period: RosterPeriod,
  requirements: CoverageRequirement[],
  now: string
): RosterPeriod {
  assertRosterEditable(period);
  return {
    ...period,
    coverageRequirements: requirements,
    version: period.version + 1,
    updatedAt: now,
  };
}

export function setShiftEligibility(
  period: RosterPeriod,
  eligibility: ShiftEligibility[],
  now: string
): RosterPeriod {
  assertRosterEditable(period);
  return { ...period, eligibility, version: period.version + 1, updatedAt: now };
}
