import { useState } from "react";
import { z } from "zod";
import { useAuth } from "@corely/web-shared/lib/auth-provider";
import { useWorkspace } from "@corely/web-shared/shared/workspaces/workspace-provider";

const FieldSchema = z.enum(["customer", "owner", "amount", "close", "followUp"]);
export type DealBoardCardField = z.infer<typeof FieldSchema>;
export const dealBoardCardFields: readonly DealBoardCardField[] = FieldSchema.options;

const AppearanceSchema = z.object({
  groupBy: z.enum(["stage", "owner"]),
  fields: z
    .array(FieldSchema)
    .max(dealBoardCardFields.length)
    .refine((fields) => new Set(fields).size === fields.length),
});

export type DealBoardAppearance = z.infer<typeof AppearanceSchema>;
export const defaultDealBoardAppearance: DealBoardAppearance = {
  groupBy: "stage",
  fields: [...dealBoardCardFields],
};

export function replaceAvailableCardFields(
  current: readonly DealBoardCardField[],
  fields: readonly DealBoardCardField[],
  available: readonly DealBoardCardField[]
): DealBoardCardField[] {
  const remaining = fields.filter((field) => available.includes(field));
  const retained = current.flatMap((field) => {
    if (!available.includes(field)) return [field];
    const replacement = remaining.shift();
    return replacement ? [replacement] : [];
  });
  return [...retained, ...remaining];
}

function readAppearance(key: string | undefined) {
  if (!key) return defaultDealBoardAppearance;
  try {
    const stored = JSON.parse(window.localStorage.getItem(key) ?? "null") as unknown;
    const result = AppearanceSchema.safeParse(stored);
    return result.success ? result.data : defaultDealBoardAppearance;
  } catch {
    return defaultDealBoardAppearance;
  }
}

export function useDealBoardAppearance(pipelineId: string) {
  const { user } = useAuth();
  const { activeWorkspaceId } = useWorkspace();
  const key =
    user?.userId && activeWorkspaceId
      ? `crm-deals-board-v1:${JSON.stringify([user.userId, activeWorkspaceId, pipelineId])}`
      : undefined;
  const [current, setCurrent] = useState(() => ({ key, value: readAppearance(key) }));
  const appearance = current.key === key ? current.value : readAppearance(key);

  function save(value: DealBoardAppearance) {
    if (!key) return;
    setCurrent({ key, value });
    try {
      window.localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // The board still applies the current preference when storage is blocked.
    }
  }

  function saveFields(
    fields: readonly DealBoardCardField[],
    available: readonly DealBoardCardField[]
  ) {
    save({
      ...appearance,
      fields: replaceAvailableCardFields(appearance.fields, fields, available),
    });
  }

  return { appearance, save, saveFields, scope: key };
}
