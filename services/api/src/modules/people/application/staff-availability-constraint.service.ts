import { createHash } from "node:crypto";
import { absenceBlocks, subtractAbsences } from "../domain/staff-absence";
import { STAFF_ABSENCE_REPOSITORY, type StaffAbsenceRepository } from "./ports/staff-absence.port";
import { BadRequestException, ConflictException, Inject, Injectable } from "@nestjs/common";
import type { StaffLinkScope } from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";
import { STAFF_REPOSITORY, type StaffRepositoryPort } from "./ports/staff-repository.port";
import {
  STAFF_AVAILABILITY_REPOSITORY,
  type StaffAvailabilityRepository,
} from "./ports/staff-availability.port";
import { staffAvailabilityWindows } from "../domain/staff-availability";

@Injectable()
export class StaffAvailabilityConstraintService {
  constructor(
    @Inject(STAFF_REPOSITORY) private readonly staff: StaffRepositoryPort,
    @Inject(STAFF_AVAILABILITY_REPOSITORY) private readonly schedules: StaffAvailabilityRepository,
    @Inject(STAFF_ABSENCE_REPOSITORY) private readonly absences: StaffAbsenceRepository
  ) {}
  // A neutral change token binds a review to the current overlapping revisions.
  // Never send absence identifiers or personnel fields to Booking.
  async absenceVersions(
    scope: StaffLinkScope,
    visits: readonly { id: string; resourceId: string; startAt: string; endAt: string }[],
    tx?: TransactionContext
  ) {
    const versions = new Map<string, string>();
    if (!visits.length) {
      return versions;
    }
    const profiles = await this.staff.list(scope, tx);
    for (const resourceId of new Set(visits.map((v) => v.resourceId))) {
      const linked = profiles.filter((profile) => profile.resourceId === resourceId);
      if (linked.length !== 1) {
        continue;
      }
      const records = await this.absences.list(scope, linked[0].id, tx);
      const blocks = records.flatMap((record) =>
        absenceBlocks([record]).map((block) => ({
          ...block,
          revision: record.id + ":" + record.revisions[record.revisions.length - 1].version,
        }))
      );
      for (const visit of visits) {
        if (visit.resourceId !== resourceId) {
          continue;
        }
        const overlaps = blocks
          .filter((block) => block.startAt < visit.endAt && visit.startAt < block.endAt)
          .map((block) => block.revision)
          .sort();
        if (overlaps.length) {
          versions.set(
            visit.id,
            createHash("sha256")
              .update(JSON.stringify([visit.id, resourceId, overlaps]))
              .digest("hex")
          );
        }
      }
    }
    return versions;
  }

  async windows(
    scope: StaffLinkScope,
    resourceId: string,
    from: Date,
    to: Date,
    tx?: TransactionContext
  ) {
    const profiles = (await this.staff.list(scope, tx)).filter((p) => p.resourceId === resourceId);
    if (!profiles.length) {
      return null;
    } // Unlinked legacy resources retain their own Booking rules.
    if (profiles.length !== 1 || profiles[0].archivedAt) {
      return [];
    }
    if (!(from < to) || to.getTime() - from.getTime() > 62 * 86400000) {
      throw new BadRequestException(
        "Staff availability ranges must be positive and at most 62 days"
      );
    }
    return subtractAbsences(
      staffAvailabilityWindows(await this.schedules.get(scope, profiles[0].id, tx), from, to),
      absenceBlocks(await this.absences.list(scope, profiles[0].id, tx))
    );
  }
  async assertAvailable(
    scope: StaffLinkScope,
    resourceId: string,
    from: Date,
    to: Date,
    tx?: TransactionContext
  ) {
    const windows = await this.windows(scope, resourceId, from, to, tx);
    if (
      windows &&
      !windows.some(
        (w) => Date.parse(w.startAt) <= from.getTime() && Date.parse(w.endAt) >= to.getTime()
      )
    ) {
      throw new ConflictException("Booking:StaffUnavailable");
    }
  }
}
