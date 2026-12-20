import { z } from "zod";

const sourceSchema = z.object({
  workspaceId: z.string().min(1),
  version: z.number().int().positive(),
  proposalFingerprint: z.string().min(1),
});

export function cashBookkeepingSourceRef(
  workspaceId: string,
  version: number,
  proposalFingerprint: string
) {
  return JSON.stringify({ workspaceId, version, proposalFingerprint });
}

export function cashBookkeepingWorkspace(sourceRef: string | undefined) {
  if (!sourceRef) {
    return null;
  }
  try {
    const source = sourceSchema.safeParse(JSON.parse(sourceRef));
    return source.success ? source.data.workspaceId : null;
  } catch {
    return null;
  }
}
