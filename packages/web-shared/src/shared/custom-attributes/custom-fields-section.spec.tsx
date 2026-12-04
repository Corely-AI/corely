import React from "react";
import { describe, expect, it, vi } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { CustomFieldsSection } from "./CustomFieldsSection";
vi.mock("./hooks", () => ({
  useCustomFieldDefinitions: () => ({ data: [], isLoading: false }),
  useCustomFieldLayout: () => ({}),
  useEntityCustomFieldValues: () => ({ isLoading: false }),
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: "en" } }),
}));
vi.mock("../i18n/ui-copy", () => ({ useUiCopy: () => (key: string) => key }));
afterEach(cleanup);
Element.prototype.hasPointerCapture = vi.fn(() => false);
Element.prototype.setPointerCapture = vi.fn();
Element.prototype.releasePointerCapture = vi.fn();
Element.prototype.scrollIntoView = vi.fn();
describe("Owner-provided typed field controls", () => {
  it("clears an optional number without turning it into zero or adding key aliases", async () => {
    const onChange = vi.fn();
    render(
      <CustomFieldsSection
        entityType="party"
        definitionSource={[
          {
            id: "number",
            key: "alias",
            label: "Count",
            type: "NUMBER",
            isActive: true,
          },
        ]}
        value={{ number: 12 }}
        onChange={onChange}
      />
    );
    await userEvent.clear(screen.getByLabelText("Count"));
    expect(onChange).toHaveBeenLastCalledWith({ number: null });
  });
  it("retains a zero amount when explicitly changing currency", async () => {
    const onChange = vi.fn();
    render(
      <CustomFieldsSection
        entityType="party"
        definitionSource={[
          {
            id: "money",
            key: "budget",
            label: "Budget",
            type: "MONEY",
            isActive: true,
          },
        ]}
        value={{ money: { amountCents: 0, currency: "EUR" } }}
        onChange={onChange}
      />
    );
    expect(screen.getByLabelText("Budget (EUR)")).toHaveValue(0);
    await userEvent.clear(screen.getByLabelText("common.currencyLabel"));
    expect(onChange).toHaveBeenLastCalledWith({ money: { amountCents: 0, currency: "" } });
  });
  it("keeps typed numeric select options through the shared select control", async () => {
    const onChange = vi.fn();
    render(
      <CustomFieldsSection
        entityType="party"
        definitionSource={[
          {
            id: "select",
            key: "choice",
            label: "Choice",
            type: "SELECT",
            isActive: true,
            options: [0, 1],
          },
        ]}
        value={{ select: 0 }}
        onChange={onChange}
      />
    );
    await userEvent.click(screen.getByRole("combobox", { name: "Choice" }));
    await userEvent.click(await screen.findByRole("option", { name: "1" }));
    expect(onChange).toHaveBeenLastCalledWith({ select: 1 });
  });
});
