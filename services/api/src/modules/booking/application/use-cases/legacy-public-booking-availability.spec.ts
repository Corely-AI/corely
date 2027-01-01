import { expect, it } from "vitest";
import { mock } from "vitest-mock-extended";
import { LegacyPublicBookingAvailabilityUseCase } from "./legacy-public-booking-availability.usecase";

type Deps = ConstructorParameters<typeof LegacyPublicBookingAvailabilityUseCase>;
type Rule = Awaited<ReturnType<Deps[2]["findByResourceId"]>>;

it.each([
  ["Europe/Berlin", "Europe/Berlin"],
  ["Berlin time", null],
  ["", null],
])("reads the zone of a resource (%s)", async (timezone, expected) => {
  const rules = mock<Deps[2]>();
  rules.findByResourceId.mockResolvedValue({ timezone } as Rule);
  const availability = new LegacyPublicBookingAvailabilityUseCase(
    mock(),
    mock(),
    rules,
    mock(),
    mock()
  );
  expect((await availability.resourceTimezone("tenant", "resource")) || null).toBe(expected);
});
