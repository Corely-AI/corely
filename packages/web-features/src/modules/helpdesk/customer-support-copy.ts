import type { CustomerSupportDetail } from "@corely/contracts";
import { helpdeskCopy } from "./helpdesk-copy";
import messages from "./locales/customer-support-copy.json";

export function customerSupportCopy(locale: string) {
  return messages[locale as keyof typeof messages] ?? messages.en;
}

export function customerSupportChannelLabel(
  channel: CustomerSupportDetail["ticket"]["channel"],
  copy: ReturnType<typeof customerSupportCopy>
) {
  return {
    EMAIL: copy.emailChannel,
    MANUAL: copy.manual,
    WEB_CHAT: copy.websiteChat,
    MOBILE: copy.mobileChannel,
  }[channel];
}

export function customerSupportStatusCopy(locale: string) {
  const t = helpdeskCopy(locale);
  const c = customerSupportCopy(locale);
  const denied =
    locale === "de"
      ? "Du hast keinen Zugriff auf den Kundensupport."
      : locale === "vi"
        ? "Bạn không có quyền truy cập hỗ trợ khách hàng."
        : "You do not have access to customer support.";
  return {
    ...t,
    denied,
    errors: { ...t.errors, denied },
    status: { ...t.status, WAITING: c.waiting },
  };
}

export function nextCustomerAction(
  ticket: Omit<CustomerSupportDetail["ticket"], "contact" | "description">,
  locale: string
) {
  const c = customerSupportCopy(locale);
  if (ticket.status === "RESOLVED" || ticket.status === "CLOSED") {
    return c.resolved;
  }
  if (ticket.status === "WAITING") {
    return c.waiting;
  }
  return ticket.queue.assigneeUserId ? c.responseNext : c.assignNext;
}

export function formatCustomerAge(instant: string, locale: string, now = Date.now()) {
  const minutes = Math.max(0, Math.floor((now - Date.parse(instant)) / 60_000));
  const relative = new Intl.RelativeTimeFormat(locale, { style: "short", numeric: "auto" });
  if (minutes >= 1440) {
    return relative.format(-Math.floor(minutes / 1440), "day");
  }
  if (minutes >= 60) {
    return relative.format(-Math.floor(minutes / 60), "hour");
  }
  return relative.format(-minutes, "minute");
}
