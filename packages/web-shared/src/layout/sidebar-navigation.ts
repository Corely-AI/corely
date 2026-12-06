import type { WorkspaceNavigationGroup } from "@corely/contracts";
import { matchPath, parsePath } from "react-router-dom";

type SidebarDestination = {
  route?: string;
  exact?: boolean;
};

/** Prefer the most specific matching destination in sidebar order. */
export function resolveCurrentSidebarDestination<T extends SidebarDestination>(
  destinations: T[],
  pathname: string,
  hash: string
): T | undefined {
  let current: T | undefined;
  let bestLength = 0;
  for (const destination of destinations) {
    if (!destination.route) {
      continue;
    }

    const { pathname: path, hash: destinationHash } = parsePath(destination.route);
    if (!path || (destinationHash && destinationHash !== hash)) {
      continue;
    }

    const match = matchPath(
      { path, end: destination.exact || path === "/" || path === "/tax" },
      pathname
    );
    if (match) {
      const length = match.pathnameBase.length + (destinationHash ? 1 : 0);
      if (length > bestLength) {
        current = destination;
        bestLength = length;
      }
    }
  }
  return current;
}

/** Resolve the menu links available to both the sidebar and navigation commands. */
export function filterSidebarNavigation(
  groups: WorkspaceNavigationGroup[],
  isHostScope: boolean,
  hiddenItemIds: readonly string[] = []
): WorkspaceNavigationGroup[] {
  if (isHostScope && hiddenItemIds.length === 0) {
    return groups;
  }

  const hiddenIds = new Set(hiddenItemIds);
  return groups
    .map((group) => ({
      ...group,
      items: group.items.filter(
        (item) =>
          !hiddenIds.has(item.id) && (isHostScope || !item.route?.startsWith("/settings/platform"))
      ),
    }))
    .filter((group) => group.items.length > 0);
}
