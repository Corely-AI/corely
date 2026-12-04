import { describe, expect, it } from "vitest";
import type { CustomFieldDefinition } from "@corely/domain";
import { normalizeCrmCustomFields } from "../domain/crm-custom-fields";
const field = (
  type: CustomFieldDefinition["type"],
  extra: Partial<CustomFieldDefinition> = {}
): CustomFieldDefinition => ({
  id: "field",
  tenantId: "tenant",
  entityType: "party",
  key: "value",
  label: "Value",
  type,
  required: false,
  isActive: true,
  isIndexed: false,
  createdAt: new Date(0),
  updatedAt: new Date(0),
  ...extra,
});
describe("CRM typed field validation", () => {
  it("keeps zero, false and optional clearing distinct", () => {
    expect(normalizeCrmCustomFields([field("NUMBER")], { field: 0 })).toEqual({ field: 0 });
    expect(normalizeCrmCustomFields([field("BOOLEAN")], { field: false })).toEqual({
      field: false,
    });
    expect(normalizeCrmCustomFields([field("NUMBER")], { field: null })).toEqual({});
  });
  it("validates defaults and required values", () => {
    expect(() => normalizeCrmCustomFields([field("NUMBER", { required: true })], {})).toThrow();
    expect(() =>
      normalizeCrmCustomFields([field("NUMBER", { defaultValue: "invalid" })], {})
    ).toThrow();
    expect(
      normalizeCrmCustomFields([field("BOOLEAN", { required: true, defaultValue: false })], {})
    ).toEqual({ field: false });
  });
  it("rejects impossible dates, non-finite numbers, unsafe money and unknown fields", () => {
    for (const [type, value] of [
      ["DATE", "2026-02-30"],
      ["NUMBER", Infinity],
      ["MONEY", { amountCents: 1.5, currency: "EUR" }],
      ["MONEY", { amountCents: 1, currency: "eur" }],
    ] as const)
      expect(() => normalizeCrmCustomFields([field(type)], { field: value })).toThrow();
    expect(() => normalizeCrmCustomFields([field("TEXT")], { foreign: "value" })).toThrow();
  });
  it("rejects removed options and duplicate selections", () => {
    expect(() =>
      normalizeCrmCustomFields([field("SELECT", { options: ["a"] })], { field: "b" })
    ).toThrow();
    expect(() =>
      normalizeCrmCustomFields([field("MULTI_SELECT", { options: ["a"] })], { field: ["a", "a"] })
    ).toThrow();
  });
});
