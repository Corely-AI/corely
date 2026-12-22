import { act, renderHook } from "@testing-library/react";
import { DealDtoSchema } from "@corely/contracts";
import { beforeEach, expect, it, vi } from "vitest";
import { useDealBoardOutreach } from "./use-deal-board-outreach";

const grants = vi.hoisted(() => ({ allowed: [] as string[], denied: [], allowAll: false }));
vi.mock("./use-crm-favorites", () => ({
  useCrmSearchScope: () => ({
    key: (...parts: string[]) => ["workspace", ...parts],
    permissions: { data: { permissions: grants } },
  }),
}));

beforeEach(() => {
  grants.allowed = [
    "crm.deals.read",
    "crm.activities.manage",
    "crm.activities.read",
    "crm.mail.send",
    "party.customers.read",
  ];
});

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

it("allows activity shortcuts without deal editing and keeps archived pipelines read-only", () => {
  grants.allowed = ["crm.deals.read", "crm.activities.manage"];
  const { result, rerender } = renderHook(
    ({ active }) => useDealBoardOutreach("default", [deal], active),
    { initialProps: { active: true } }
  );

  expect(result.current.canLog).toBe(true);
  expect(result.current.canEmail).toBe(false);
  act(() => result.current.open(deal, "schedule"));
  expect(result.current.action?.kind).toBe("schedule");
  rerender({ active: false });
  expect(result.current.canLog).toBe(false);
  expect(result.current.action).toBeUndefined();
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
