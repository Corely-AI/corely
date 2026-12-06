import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Optional,
} from "@nestjs/common";
import { PrismaService, getPrismaClient } from "@corely/data";
import type { TransactionContext } from "@corely/kernel";
import { StaffAvailabilityConstraintService } from "../../../people/public";
import {
  BOOKING_STAFF_SCHEDULE,
  type BookingStaffSchedulePort,
} from "../../application/ports/booking-staff-schedule.port";
import { staffWindowsCover } from "../../domain/staff-window-intersection";

@Injectable()
export class BookingStaffConstraintAdapter {
  constructor(
    private readonly prisma: PrismaService,
    private readonly staff: StaffAvailabilityConstraintService,
    // Published staff schedule (Shifts); `null` windows leave the People check as the only rule.
    @Optional()
    @Inject(BOOKING_STAFF_SCHEDULE)
    private readonly schedule?: BookingStaffSchedulePort
  ) {}
  async assertAvailable(
    tenantId: string,
    workspaceId: string | null,
    resourceId: string,
    from: Date,
    to: Date,
    tx: TransactionContext
  ) {
    const resource = await getPrismaClient(this.prisma, tx).bookingResource.findFirst({
      where: { id: resourceId, tenantId, isActive: true },
      select: { workspaceId: true },
    });
    if (!resource || (resource.workspaceId && resource.workspaceId !== workspaceId)) {
      throw new BadRequestException("Resource is unavailable in this workspace");
    }
    if (resource.workspaceId) {
      const scope = { tenantId, workspaceId: resource.workspaceId };
      await this.staff.assertAvailable(scope, resourceId, from, to, tx);
      const scheduled = this.schedule
        ? await this.schedule.bookingWindows(scope, resourceId, from, to, tx)
        : null;
      if (scheduled && !staffWindowsCover(scheduled, from, to)) {
        throw new ConflictException("Booking:StaffUnavailable");
      }
    }
  }
}
