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

/**
 * Find the heading to show above each item of an app group: the label key of the item's section
 * where a labelled section starts, otherwise undefined. Follows the server order, so a tenant
 * order override that splits a section repeats its heading instead of moving items.
 */
export function resolveSidebarSectionHeadings(
  items: ReadonlyArray<{ section?: string }>,
  resolveLabelKey: (section: string) => string | undefined
): Array<string | undefined> {
  return items.map((item, index) =>
    !item.section || item.section === items[index - 1]?.section
      ? undefined
      : resolveLabelKey(item.section)
  );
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
