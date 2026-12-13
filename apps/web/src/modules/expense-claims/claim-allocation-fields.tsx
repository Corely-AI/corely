import type { EntityDimensionAssignment, ExpenseClaimAllocationOption } from "@corely/contracts";
import { Checkbox, Label } from "@corely/ui";

/** Cost dimensions configured for expenses, shown only when the workspace uses them. */
export function ClaimAllocationFields({
  options,
  value,
  onChange,
}: {
  options: ExpenseClaimAllocationOption[];
  value: EntityDimensionAssignment[];
  onChange: (value: EntityDimensionAssignment[]) => void;
}) {
  const chosen = (typeId: string) => value.find((item) => item.typeId === typeId)?.valueIds ?? [];
  const choose = (typeId: string, valueIds: string[]) =>
    onChange([
      ...value.filter((item) => item.typeId !== typeId),
      ...(valueIds.length ? [{ typeId, valueIds }] : []),
    ]);
  return (
    <>
      {options.map(({ typeId, name, required, allowMultiple, values }) => {
        const label = required ? `${name} *` : name;
        const id = `claim-allocation-${typeId}`;
        return allowMultiple ? (
          <fieldset key={typeId} className="space-y-2">
            <legend className="text-sm font-medium">{label}</legend>
            {values.map((item) => (
              <div key={item.id} className="flex items-center gap-2">
                <Checkbox
                  id={`${id}-${item.id}`}
                  checked={chosen(typeId).includes(item.id)}
                  onCheckedChange={(checked) =>
                    choose(
                      typeId,
                      checked === true
                        ? [...chosen(typeId), item.id]
                        : chosen(typeId).filter((valueId) => valueId !== item.id)
                    )
                  }
                />
                <Label htmlFor={`${id}-${item.id}`} className="font-normal">
                  {item.name}
                </Label>
              </div>
            ))}
          </fieldset>
        ) : (
          <div key={typeId} className="space-y-2">
            <Label htmlFor={id}>{label}</Label>
            <select
              id={id}
              className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
              value={chosen(typeId)[0] ?? ""}
              onChange={(event) => choose(typeId, event.target.value ? [event.target.value] : [])}
            >
              <option value="">—</option>
              {values.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </div>
        );
      })}
    </>
  );
}
