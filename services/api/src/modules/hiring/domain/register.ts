import type { HiringCandidate, HiringOpening } from "@corely/contracts";

export function isDuplicate(
  existing: HiringCandidate[],
  input: Pick<HiringCandidate, "openingId" | "email" | "phone">
) {
  const digits = (phone: string) => phone.replace(/\D/g, "").replace(/^00/, "");
  return existing.some(
    (c) =>
      c.openingId === input.openingId &&
      (c.email === input.email || (input.phone && digits(c.phone) === digits(input.phone)))
  );
}

export function visibleRegister(
  openings: HiringOpening[],
  candidates: HiringCandidate[],
  userId: string,
  canManage: boolean
) {
  const visible = openings.filter((o) => canManage || o.managerId === userId);
  const ids = new Set(visible.map((o) => o.id));
  return { openings: visible, candidates: candidates.filter((c) => ids.has(c.openingId)) };
}
