import {
  resolveCorelyLocale,
  type WorkspaceNavigationGroup,
  type WorkspaceNavigationItem,
} from "@corely/contracts";
import { useTranslation } from "react-i18next";
import { useBookingWorkspace } from "./use-booking-workspace";
import messages from "./shared/locales/i18n.json";

const studioLinks = {
  schedule: { label: "schedule", icon: "Calendar", route: "/openbuk/app" },
  team: { label: "team", icon: "Users", route: "/people/me" },
  "daily-work": { label: "dailyWork", icon: "ListChecks", route: "/tasks" },
  decisions: { label: "decisions", icon: "Inbox", route: "/requests/inbox" },
  knowledge: { label: "knowledge", icon: "BookOpen", route: "/knowledge" },
} as const;

export function useBookingNavigation(groups: WorkspaceNavigationGroup[], isStudioRoute: boolean) {
  const { i18n } = useTranslation();
  const booking = groups.find(({ id }) => id === "booking");
  const { data } = useBookingWorkspace(!!booking || isStudioRoute);
  if (!data || (!booking && !isStudioRoute)) {
    return groups;
  }

  const copy = messages[resolveCorelyLocale(i18n.resolvedLanguage ?? i18n.language)];
  const items = data.links.flatMap<WorkspaceNavigationItem>(({ id }, index) => {
    if (!isStudioRoute && !data.hasPublishedStudio) {
      return [];
    }
    const { label, icon, route } = studioLinks[id];
    return [
      {
        id: "openbuk-" + id,
        section: "booking",
        label: copy[label],
        icon,
        route,
        order: index + 10,
        exact: id === "schedule",
      },
    ];
  });
  if (data.canSetUpStudio) {
    items.push({
      id: "openbuk-settings",
      section: "booking",
      label: copy.settings,
      icon: "Settings",
      route: "/openbuk/app/settings",
      order: 20,
    });
  }

  if (!booking && !items.length) {
    return groups;
  }
  const group = booking ?? {
    id: "booking",
    labelKey: "nav.groups.booking",
    defaultLabel: "Booking",
    order: 1,
    items: [],
  };
  return [
    ...groups.filter(({ id }) => id !== group.id),
    { ...group, items: data.hasPublishedStudio ? items : [...group.items, ...items] },
  ];
}
