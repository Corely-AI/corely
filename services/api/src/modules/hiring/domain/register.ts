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
  canManage: boolean,
  now: number
) {
  const managed = new Set(
    openings.filter((o) => canManage || o.managerId === userId).map((o) => o.id)
  );
  const openIds = new Set(openings.filter((o) => o.status === "open").map((o) => o.id));
  const visible = new Set(managed);
  const result: HiringCandidate[] = [];
  for (const candidate of candidates) {
    // A delayed worker must not extend the read or download window.
    if (candidate.retentionAt && Date.parse(candidate.retentionAt) <= now) {
      continue;
    }
    if (managed.has(candidate.openingId)) {
      result.push(candidate);
      continue;
    }
    const interviews = candidate.interviews.filter((i) => i.interviewerIds.includes(userId));
    if (
      !openIds.has(candidate.openingId) ||
      !interviews.length ||
      candidate.decision ||
      candidate.retentionAt
    ) {
      continue;
    }
    visible.add(candidate.openingId);
    // Explicit projection keeps future private fields out of interviewer views.
    const { id, version, openingId, name, stage } = candidate;
    result.push({
      id,
      version,
      openingId,
      name,
      stage,
      interviews,
      email: "",
      phone: "",
      source: "",
      notes: "",
      history: [],
      documents: [],
      decision: null,
      retentionAt: null,
      staffId: null,
    });
  }
  return { openings: openings.filter((o) => visible.has(o.id)), candidates: result };
}
