import { Module } from "@nestjs/common";
import { DataModule } from "@corely/data";
import { CoachingBookingCheckoutStore } from "../infrastructure/persist/coaching-booking-checkout.store";

export const COACHING_BOOKING_HOST_QUERY = Symbol("COACHING_BOOKING_HOST_QUERY");
export type CoachingBookingHostQuery = Pick<CoachingBookingCheckoutStore, "hostForHold">;

@Module({
  imports: [DataModule],
  providers: [
    CoachingBookingCheckoutStore,
    { provide: COACHING_BOOKING_HOST_QUERY, useExisting: CoachingBookingCheckoutStore },
  ],
  exports: [CoachingBookingCheckoutStore, COACHING_BOOKING_HOST_QUERY],
})
export class CoachingBookingCheckoutModule {}
