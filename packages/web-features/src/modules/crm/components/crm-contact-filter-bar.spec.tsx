import { useState } from "react";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { crmContactFilterToQuery, parseCrmContactFilterQuery } from "@corely/contracts";
import { crmIdentitiesApi } from "@corely/web-shared/lib/crm-identities-api";
import { CrmContactFilterBar } from "./crm-contact-filter-bar";
import {
  addTagFilter,
  emptyContactFilterDraft,
  toContactFilter,
  type ContactFilterDraft,
} from "../lib/crm-contact-filter";

const getMock = vi.fn();

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: "en" } }),
}));

vi.mock("@corely/web-shared/shared/custom-attributes", () => ({
  useCustomFieldDefinitions: () => ({
    data: [{ key: "plan", label: "Plan", isActive: true }],
  }),
}));

vi.mock("@corely/web-shared/lib/api-client", () => ({
  apiClient: { get: (...args: unknown[]) => getMock(...args) },
}));

function Harness({ onState }: { onState: (state: ContactFilterDraft) => void }) {
  const [state, setState] = useState(emptyContactFilterDraft);
  return (
    <CrmContactFilterBar
      value={state}
      onChange={(next) => {
        setState(next);
        onState(next);
      }}
    />
  );
}

describe("CrmContactFilterBar", () => {
  beforeEach(() => getMock.mockReset());

  it("builds the same query string as the shared contract writer", async () => {
    let state = emptyContactFilterDraft();
    render(<Harness onState={(next) => (state = next)} />);

    const tagInput = screen.getByLabelText("crm.audience.tags");
    fireEvent.change(tagInput, { target: { value: "vip" } });
    fireEvent.keyDown(tagInput, { key: "Enter" });
    fireEvent.change(tagInput, { target: { value: "newsletter" } });
    fireEvent.keyDown(tagInput, { key: "Enter" });
    fireEvent.click(screen.getByRole("radio", { name: "crm.audience.matchAll" }));

    fireEvent.click(screen.getByRole("button", { name: /crm.audience.addField/ }));
    fireEvent.change(screen.getByLabelText("crm.audience.fieldKey"), {
      target: { value: "plan" },
    });
    fireEvent.change(screen.getByLabelText("crm.audience.fieldValue"), {
      target: { value: "pro" },
    });
    fireEvent.click(screen.getByRole("button", { name: "crm.audience.permission.basis.OPT_IN" }));

    const filter = toContactFilter(state, { kind: "INDIVIDUAL" });
    const query = crmContactFilterToQuery(filter);
    expect(query.toString()).toBe(
      "kind=INDIVIDUAL&tag=vip&tag=newsletter&tagMatch=all&field=plan%3Dpro&permission=OPT_IN"
    );
    // The API parses the same query back into the filter the user built. Repeated keys arrive
    // as arrays, as the HTTP query parser delivers them.
    const parsed: Record<string, string | string[]> = {};
    for (const name of new Set(query.keys())) {
      const values = query.getAll(name);
      parsed[name] = values.length > 1 ? values : values[0];
    }
    expect(parseCrmContactFilterQuery(parsed)).toMatchObject({
      tags: ["vip", "newsletter"],
      tagMatch: "all",
      fields: [{ key: "plan", value: "pro" }],
      permission: ["OPT_IN"],
    });

    getMock.mockResolvedValue({ items: [], nextCursor: null, total: 0 });
    await crmIdentitiesApi.list({
      ...filter,
      kind: "INDIVIDUAL",
      pageSize: 30,
      includeCount: true,
    });
    expect(getMock).toHaveBeenCalledWith(
      `/crm/identities?${query.toString()}&pageSize=30&count=true`
    );
  });

  it("ignores incomplete field rows and duplicate tags", () => {
    const draft: ContactFilterDraft = {
      ...emptyContactFilterDraft(),
      tags: addTagFilter(addTagFilter([], "VIP"), "vip"),
      fields: [
        { key: "plan", value: "" },
        { key: "1bad", value: "x" },
      ],
    };
    expect(draft.tags).toEqual(["VIP"]);
    expect(toContactFilter(draft, { kind: "INDIVIDUAL", q: "  ann " })).toMatchObject({
      q: "ann",
      fields: [],
    });
  });
});
