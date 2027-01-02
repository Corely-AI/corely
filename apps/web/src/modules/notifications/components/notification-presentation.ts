import {
  AlertCircle,
  AlertTriangle,
  Bell,
  CalendarDays,
  ClipboardCheck,
  Landmark,
  LifeBuoy,
  Megaphone,
  NotebookPen,
  Receipt,
  Users,
  type LucideIcon,
} from "lucide-react";
import {
  OperationalRequestReviewReminderType,
  corelyLocaleDetails,
  resolveCorelyLocale,
  type NotificationListItem,
} from "@corely/contracts";

const MODULE_ICON: Record<string, LucideIcon> = {
  crm: Users,
  finance: Landmark,
  "finance-inbox": Landmark,
  helpdesk: LifeBuoy,
  invoices: Receipt,
  notifications: Megaphone,
  requests: ClipboardCheck,
  shifts: CalendarDays,
  "team-meetings": NotebookPen,
};

export function notificationIcon({ severity, resource }: NotificationListItem): LucideIcon {
  if (severity === "critical") {
    return AlertCircle;
  }
  if (severity === "warning") {
    return AlertTriangle;
  }
  return MODULE_ICON[resource.module] ?? Bell;
}

/** Titles are stored as text, except the request reminder, which is shown in the app language. */
export const isRequestReminder = ({ type }: NotificationListItem) =>
  type === OperationalRequestReviewReminderType;

const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ["day", 86_400],
  ["hour", 3_600],
  ["minute", 60],
];
const WEEK_SECONDS = 7 * 86_400;

/** "5 minutes ago" for the past week, then the date. */
export function formatNotificationTime(iso: string, language: string, now = Date.now()): string {
  const locale = corelyLocaleDetails[resolveCorelyLocale(language)].format;
  const date = new Date(iso);
  const seconds = Math.max(0, Math.round((now - date.getTime()) / 1000));
  if (seconds >= WEEK_SECONDS) {
    return new Intl.DateTimeFormat(locale, { dateStyle: "medium" }).format(date);
  }
  const relative = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  const [unit, size] = UNITS.find(([, unitSeconds]) => seconds >= unitSeconds) ?? ["second", 1];
  return relative.format(unit === "second" ? 0 : -Math.floor(seconds / size), unit);
}
