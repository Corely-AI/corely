import { useEffect, useState } from "react";
import type { DealDto } from "@corely/contracts";
import { hasPermission } from "@corely/web-shared/shared/lib/permissions";
import { useCrmSearchScope } from "./use-crm-favorites";
import { useImportRequestKey } from "../components/crm-import-ui";

export type DealBoardAction = "email" | "call" | "schedule";

export function useDealBoardOutreach(
  pipelineId: string,
  deals: DealDto[],
  isPipelineActive: boolean
) {
  const { key, permissions } = useCrmSearchScope();
  const scope = JSON.stringify(key("deal-board-outreach", pipelineId));
  const grants = permissions.data?.permissions;
  const canLog =
    isPipelineActive &&
    ["crm.deals.read", "crm.activities.manage"].every((permission) =>
      hasPermission(grants, permission)
    );
  const canEmail =
    canLog &&
    ["crm.mail.send", "crm.activities.read", "party.customers.read"].every((permission) =>
      hasPermission(grants, permission)
    );
  const requestKeys = useImportRequestKey();
  const [selected, setSelected] = useState<{
    scope: string;
    kind: DealBoardAction;
    deal: DealDto;
  }>();
  const current = selected && deals.find(({ id }) => id === selected.deal.id);
  const action =
    selected?.scope === scope &&
    canLog &&
    current?.status === "OPEN" &&
    (selected.kind !== "email" ||
      (canEmail &&
        selected.deal.partyId === current.partyId &&
        selected.deal.companyId === current.companyId))
      ? selected
      : undefined;
  useEffect(() => {
    if (selected && !action) {
      setSelected(undefined);
    }
  }, [selected, action]);

  function open(deal: DealDto, kind: DealBoardAction) {
    setSelected({ scope, deal, kind });
  }
  function close() {
    setSelected(undefined);
  }
  return { action, open, close, canLog, canEmail, requestKeys, scope };
}
