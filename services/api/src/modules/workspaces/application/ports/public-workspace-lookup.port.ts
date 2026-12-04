export type PublicWorkspaceCandidate = {
  id: string;
  tenantId: string;
  slug: string | null;
  publicEnabled: boolean | null;
  publicModules: unknown;
};

export const PUBLIC_WORKSPACE_LOOKUP = Symbol("PUBLIC_WORKSPACE_LOOKUP");

export interface PublicWorkspaceLookup {
  findByDomain(host: string): Promise<PublicWorkspaceCandidate | null>;
  findBySlug(normalizedSlug: string): Promise<PublicWorkspaceCandidate | null>;
}
