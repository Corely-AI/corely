import { PaidCoachingServiceSnapshotSchema } from "@corely/contracts";
import { ConflictException } from "@nestjs/common";

export interface PaidCoachingServiceMutation {
  isActive?: boolean;
  priceCents?: number | null;
  currency?: string | null;
}

export function assertPaidCoachingServiceMutation(input: PaidCoachingServiceMutation) {
  if (input.isActive === true) {
    throw new ConflictException("Paid coaching services stay private in standard Booking.");
  }
  if (
    (input.priceCents !== undefined &&
      !PaidCoachingServiceSnapshotSchema.shape.priceCents.safeParse(input.priceCents).success) ||
    (input.currency !== undefined &&
      !PaidCoachingServiceSnapshotSchema.shape.currency.safeParse(input.currency?.toUpperCase())
        .success)
  ) {
    throw new ConflictException("Set a positive price and a three-letter currency on the service.");
  }
}
