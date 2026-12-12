import { z } from "zod";
import type { CustomFieldDefinition } from "@corely/domain";
import { validateAndNormalizeCustomValues } from "@corely/domain";
import { ValidationError } from "@corely/kernel";
const date = z.string().refine((value) => {
  const day = value.slice(0, 10);
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(day) &&
    !Number.isNaN(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === day
  );
}, "Use a valid calendar date");
export function normalizeCrmCustomFields(
  definitions: CustomFieldDefinition[],
  values: Record<string, unknown>
) {
  const byKey: Record<string, unknown> = {};
  for (const [id, value] of Object.entries(values)) {
    const field = definitions.find((definition) => definition.id === id);
    if (!field) {
      throw new ValidationError("Unknown or archived custom field");
    }
    byKey[field.key] = value;
  }
  for (const field of definitions) {
    const raw = byKey[field.key] ?? field.defaultValue;
    if (raw === undefined || raw === null) {
      if (field.required) {
        throw new ValidationError("A required custom field is missing");
      }
      continue;
    }
    const option = z.union([z.string().max(200), z.number().finite(), z.boolean()]);
    const schema = {
      TEXT: z
        .string()
        .max(2000)
        .min(field.required ? 1 : 0),
      NUMBER: z.number().finite().min(-1e12).max(1e12),
      DATE: date,
      BOOLEAN: z.boolean(),
      SELECT: option.refine((value) => !field.options || field.options.includes(value)),
      MULTI_SELECT: z
        .array(option)
        .max(100)
        .refine(
          (value) =>
            new Set(value).size === value.length &&
            value.every((entry) => !field.options || field.options.includes(entry))
        ),
      MONEY: z
        .object({
          amountCents: z.number().int().safe(),
          currency: z.string().regex(/^[A-Z]{3}$/),
        })
        .strict(),
    }[field.type];
    const parsed = schema.safeParse(raw);
    if (!parsed.success) {
      throw new ValidationError("Invalid value for custom field " + field.label);
    }
    byKey[field.key] = parsed.data;
  }
  try {
    const normalized = validateAndNormalizeCustomValues(definitions, byKey);
    return Object.fromEntries(
      definitions
        .filter((field) => field.key in normalized)
        .map((field) => [
          field.id,
          normalized[field.key] instanceof Date
            ? (normalized[field.key] as Date).toISOString()
            : normalized[field.key],
        ])
    );
  } catch {
    throw new ValidationError("Custom field values do not match current metadata");
  }
}
