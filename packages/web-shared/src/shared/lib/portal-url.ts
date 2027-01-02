/** Address of a workspace's student and guardian portal. Every web host serves this path. */
export function getPortalUrl(workspaceSlug: string | null | undefined): string | null {
  return workspaceSlug ? `/w/${encodeURIComponent(workspaceSlug)}/portal` : null;
}
