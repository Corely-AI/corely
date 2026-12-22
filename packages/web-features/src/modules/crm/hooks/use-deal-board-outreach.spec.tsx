import { act, renderHook } from "@testing-library/react";
import { DealDtoSchema } from "@corely/contracts";
import { expect, it, vi } from "vitest";
import { useDealBoardOutreach } from "./use-deal-board-outreach";

vi.mock("./use-crm-favorites", () => ({
  useCrmSearchScope: () => ({
    key: (...parts: string[]) => ["workspace", ...parts],
    permissions: { data: { permissions: [] } },
  }),
}));
vi.mock("@corely/web-shared/shared/lib/permissions", () => ({ hasPermission: () => true }));

const deal = DealDtoSchema.parse({
  id: "deal",
  title: "Canal Books renewal",
  version: 1,
  tenantId: "tenant",
  partyId: "original-party",
  stageId: "lead",
  currency: "EUR",
  amountCents: null,
  expectedCloseDate: null,
  probability: null,
  status: "OPEN",
  ownerUserId: null,
  notes: null,
  tags: [],
  wonAt: null,
  lostAt: null,
  lostReason: null,
  createdAt: "2026-02-01T00:00:00.000Z",
  updatedAt: "2026-02-01T00:00:00.000Z",
});

it.each(["partyId", "companyId"] as const)("dismisses email after %s changes", (field) => {
  const { result, rerender } = renderHook(
    ({ current }) => useDealBoardOutreach("default", [current], true),
    { initialProps: { current: deal } }
  );

  act(() => result.current.open(deal, "email"));
  expect(result.current.action?.deal.partyId).toBe("original-party");
  rerender({ current: { ...deal, title: "Renewal updated", version: 2 } });
  expect(result.current.action?.kind).toBe("email");
  rerender({ current: { ...deal, [field]: "different-party", version: 3 } });
  expect(result.current.action).toBeUndefined();
  rerender({ current: deal });
  expect(result.current.action).toBeUndefined();
});
