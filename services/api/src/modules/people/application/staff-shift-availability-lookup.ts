import { BadRequestException, Inject, Injectable } from "@nestjs/common";
import type { StaffAvailability, StaffLinkScope } from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";
import { absenceBlocks } from "../domain/staff-absence";
import { staffAvailabilityWindows, type AvailabilityWindow } from "../domain/staff-availability";
import { STAFF_ABSENCE_REPOSITORY, type StaffAbsenceRepository } from "./ports/staff-absence.port";
import {
  STAFF_AVAILABILITY_REPOSITORY,
  type StaffAvailabilityRepository,
} from "./ports/staff-availability.port";

/** A neutral unavailable block. Carries the People record id only; never kind, reason or notes. */
export interface StaffUnavailableBlock {
  startAt: string;
  endAt: string;
  sourceId: string;
}

/**
 * Neutral planning facts for one staff member inside the requested ranges. Raw patterns,
 * exception details and personnel reasons stay in People.
 */
export interface StaffShiftAvailability {
  staffId: string;
  /** False when no working pattern was ever published; consumers then apply no pattern rules. */
  patternConfigured: boolean;
  /** Real instants inside a published working pattern's hours (DST-aware, merged). */
  workingWindows: AvailabilityWindow[];
  /** Real instants in which some published working pattern is in effect. */
  effectiveWindows: AvailabilityWindow[];
  /** Approved absences overlapping the ranges, as anonymous blocks. */
  unavailableBlocks: StaffUnavailableBlock[];
}

const dayMs = 86_400_000;
const maxRanges = 600;
const maxSpanMs = 62 * dayMs;

function mergeRanges(ranges: readonly AvailabilityWindow[]): AvailabilityWindow[] {
  const sorted = ranges
    .map((range) => ({ start: Date.parse(range.startAt), end: Date.parse(range.endAt) }))
    .sort((first, second) => first.start - second.start);
  const merged: { start: number; end: number }[] = [];
  for (const range of sorted) {
    const last = merged.at(-1);
    if (last && range.start <= last.end) {
      last.end = Math.max(last.end, range.end);
    } else {
      merged.push({ ...range });
    }
  }
  return merged.flatMap(({ start, end }) => {
    const parts: AvailabilityWindow[] = [];
    for (let cursor = start; cursor < end; cursor += maxSpanMs) {
      parts.push({
        startAt: new Date(cursor).toISOString(),
        endAt: new Date(Math.min(cursor + maxSpanMs, end)).toISOString(),
      });
    }
    return parts;
  });
}

function clip(windows: AvailabilityWindow[], range: AvailabilityWindow): AvailabilityWindow[] {
  return windows.flatMap((window) => {
    const startAt = window.startAt > range.startAt ? window.startAt : range.startAt;
    const endAt = window.endAt < range.endAt ? window.endAt : range.endAt;
    return startAt < endAt ? [{ startAt, endAt }] : [];
  });
}

/** Instants covered by the plan in effect: the latest started plan wins until its own end. */
function effectiveCoverage(schedule: StaffAvailability): AvailabilityWindow[] {
  const plans = schedule.plans
    .map((plan) => ({
      start: Date.parse(plan.startsAt),
      end: plan.endsAt ? Date.parse(plan.endsAt) : Number.POSITIVE_INFINITY,
    }))
    .sort((first, second) => first.start - second.start);
  return plans.flatMap((plan, index) => {
    const end = Math.min(plan.end, plans[index + 1]?.start ?? Number.POSITIVE_INFINITY);
    return plan.start < end
      ? [
          {
            startAt: new Date(plan.start).toISOString(),
            endAt: Number.isFinite(end) ? new Date(end).toISOString() : "9999-12-31T00:00:00.000Z",
          },
        ]
      : [];
  });
}

/**
 * Narrow People read for roster planning (Shifts). Callers authorize the request; this lookup
 * returns only neutral windows and anonymous unavailable blocks for the given workspace scope.
 */
@Injectable()
export class StaffShiftAvailabilityLookup {
  constructor(
    @Inject(STAFF_AVAILABILITY_REPOSITORY) private readonly schedules: StaffAvailabilityRepository,
    @Inject(STAFF_ABSENCE_REPOSITORY) private readonly absences: StaffAbsenceRepository
  ) {}

  async forStaff(
    scope: StaffLinkScope,
    staffId: string,
    ranges: readonly AvailabilityWindow[],
    tx?: TransactionContext
  ): Promise<StaffShiftAvailability> {
    if (ranges.length > maxRanges) {
      throw new BadRequestException(`At most ${maxRanges} availability ranges per request`);
    }
    for (const range of ranges) {
      const span = Date.parse(range.endAt) - Date.parse(range.startAt);
      if (!(span > 0) || span > maxSpanMs) {
        throw new BadRequestException("Availability ranges must be positive and at most 62 days");
      }
    }
    const merged = mergeRanges(ranges);
    const schedule = await this.schedules.get(scope, staffId, tx);
    const patternConfigured = schedule.plans.length > 0;
    const coverage = effectiveCoverage(schedule);
    const records = await this.absences.list(scope, staffId, tx);
    const unavailableBlocks = records
      .flatMap((record) =>
        absenceBlocks([record]).map((block) => ({ ...block, sourceId: record.id }))
      )
      .filter((block) =>
        merged.some((range) => block.startAt < range.endAt && range.startAt < block.endAt)
      )
      .sort(
        (first, second) =>
          first.startAt.localeCompare(second.startAt) ||
          first.sourceId.localeCompare(second.sourceId)
      );
    return {
      staffId,
      patternConfigured,
      workingWindows: patternConfigured
        ? merged.flatMap((range) =>
            staffAvailabilityWindows(schedule, new Date(range.startAt), new Date(range.endAt))
          )
        : [],
      effectiveWindows: merged.flatMap((range) => clip(coverage, range)),
      unavailableBlocks,
    };
  }
}
