import type { OpenBukAppointment, OpenBukStudio } from "@corely/contracts";
import type { StudioScope } from "../ports/openbuk-repository.port";
import type { StaffWindowsPort } from "../ports/booking-staff-schedule.port";

export async function markAbsenceConflicts(
  scope: StudioScope,
  appointments: OpenBukAppointment[],
  staff: StaffWindowsPort,
  clock: Date
) {
  const now = clock.toISOString();
  const visits = appointments.flatMap((item) =>
    item.status === "CONFIRMED" && item.startAt > now && item.staffId && item.serviceId
      ? [{ id: item.id, resourceId: item.staffId, startAt: item.startAt, endAt: item.endAt }]
      : []
  );
  const versions = await staff.absenceVersions?.(scope, visits);
  for (const appointment of appointments) {
    const version = versions?.get(appointment.id);
    if (version) {
      appointment.absenceVersion = version;
    }
  }
}
export function defaultService(studio: OpenBukStudio) {
  const {
    serviceId,
    serviceName,
    durationMinutes,
    priceCents,
    currency,
    bufferBeforeMinutes,
    bufferAfterMinutes,
    staffId,
    staffName,
    timezone,
  } = studio;
  return {
    serviceId,
    serviceName,
    durationMinutes,
    priceCents,
    currency,
    bufferBeforeMinutes,
    bufferAfterMinutes,
    staff: [{ staffId, staffName, timezone }],
  };
}
