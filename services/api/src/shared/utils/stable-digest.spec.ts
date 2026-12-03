import { describe, expect, it } from "vitest";
import { stableDigest } from "./stable-digest";
describe("persisted JSON digests", () => {
  it("binds nested values consistently across JSON key ordering and date serialization", () => {
    const source = {
      z: 1,
      a: { c: new Date("2026-01-02T00:00:00Z"), b: 2 },
      rows: [{ y: "text", x: null }],
    };
    const stored = {
      rows: [{ x: null, y: "text" }],
      a: { b: 2, c: "2026-01-02T00:00:00.000Z" },
      z: 1,
    };
    expect(stableDigest(source)).toBe(stableDigest(stored));
    expect(stableDigest(source)).not.toBe(stableDigest({ ...stored, z: 2 }));
  });
});
