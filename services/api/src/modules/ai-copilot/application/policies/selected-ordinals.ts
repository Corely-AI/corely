import { z } from "zod";

/** Reads `{"ids":[2,1]}` from a model. Anything else, or an id that was not offered, selects nothing. */
export function selectedOrdinals(raw: string, offered: number, max: number): number[] {
  if (raw.length > 120) {
    return [];
  }
  try {
    const parsed = z
      .object({ ids: z.array(z.number().int().positive()).max(max) })
      .strict()
      .safeParse(JSON.parse(raw));
    return parsed.success && parsed.data.ids.every((id) => id <= offered)
      ? [...new Set(parsed.data.ids)]
      : [];
  } catch {
    return [];
  }
}
