import { Injectable } from "@nestjs/common";
import { PrismaService } from "@corely/data";

@Injectable()
export class BookingHoldExpiryStore {
  constructor(private readonly prisma: PrismaService) {}

  expireBefore(now: Date) {
    return this.prisma.bookingHold.updateMany({
      where: {
        status: "ACTIVE",
        expiresAt: { lt: now },
      },
      data: { status: "EXPIRED" },
    });
  }
}
