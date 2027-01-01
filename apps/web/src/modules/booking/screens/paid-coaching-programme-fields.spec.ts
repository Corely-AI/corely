import { describe, expect, it } from "vitest";
import { toProgrammeSettings, toProgrammeSettingsDraft } from "./paid-coaching-programme-fields";

describe("programme settings", () => {
  it("keeps saved values through an edit", () => {
    const saved = { programme: { sessionCount: 52, intervalWeeks: 1 }, clientAssistant: true };
    expect(toProgrammeSettings(toProgrammeSettingsDraft(saved))).toEqual(saved);
  });

  it("stays a single session without an assistant by default", () => {
    expect(toProgrammeSettings(toProgrammeSettingsDraft())).toEqual({
      programme: undefined,
      clientAssistant: undefined,
    });
  });
});
