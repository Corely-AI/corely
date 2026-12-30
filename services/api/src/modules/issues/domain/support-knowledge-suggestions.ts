import type { CustomerSupportTopic } from "@corely/contracts";

const topics = {
  BOOKING: {
    pattern: /\b(?:bookings?|schedules?|appointments?|reservations?|calendar)\b/i,
    label: "Bookings and schedules",
    steps:
      "Locate the booking in the schedule. Check the date, current status and any applicable change rules before suggesting the next step.",
  },
  PAYMENT: {
    pattern: /\b(?:payments?|invoices?|receipts?|refunds?|charges?|billing)\b/i,
    label: "Payments and billing",
    steps:
      "Check the payment status and related billing record. Explain what the status means and where to find the receipt. Ask an authorized operator to verify account-specific changes.",
  },
  ACCOUNT: {
    pattern: /\b(?:log\s?in|sign\s?in|access|profiles?|accounts?|permissions?)\b/i,
    label: "Account access",
    steps:
      "Confirm which workspace or account the customer is trying to open. Ask the workspace owner to verify access if the correct account cannot open it.",
  },
  NOTIFICATIONS: {
    pattern: /\b(?:notifications?|reminders?|alerts?|deliverability)\b/i,
    label: "Notifications and reminders",
    steps:
      "Check the type of notification, the configured delivery channel and the expected time. Review the notification settings before escalating a repeated delay.",
  },
};

export function supportTopic(approvedReply: string): CustomerSupportTopic {
  const text = approvedReply.normalize("NFKC").replace(/\p{Cf}/gu, "");
  return (
    (Object.keys(topics) as Array<keyof typeof topics>).find((topic) =>
      topics[topic].pattern.test(text)
    ) ?? "GENERAL"
  );
}

export function supportArticle(topic: CustomerSupportTopic, approvedReply: string) {
  const template = topic === "GENERAL" ? null : topics[topic];
  const activityHint =
    topic === "BOOKING" && /\b(?:activity|history)\b/i.test(approvedReply)
      ? " Open the booking’s activity or history to review earlier changes."
      : "";
  return {
    title: template?.label ?? "Answer a common support question",
    content: {
      kind: "page" as const,
      text: template
        ? template.steps + activityHint
        : "Outline the general steps from the approved answer in Helpdesk. Describe the expected result and when to ask a reviewer for help.",
    },
  };
}

export function supportEngineeringDraft(topic: keyof typeof topics, count: number) {
  const label = topics[topic].label;
  return {
    title: `Investigate recurring support questions about ${label.toLowerCase()}`,
    description: `${count} reviewed support conversations in this workspace matched this topic. Check whether the current behavior, guidance or error messages explain the repeated questions. Add reproducible steps from synthetic data, the expected behavior and any known version details before sharing.`,
  };
}

export function supportArticleIncludesPrivateData(
  text: string,
  knownIdentifiers: (string | undefined)[]
) {
  const normalize = (value: string) =>
    value
      .normalize("NFKC")
      .replace(/\p{Cf}/gu, "")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, " ")
      .trim();
  const input = ` ${normalize(text)} `;
  return knownIdentifiers.some((identifier) => {
    if (!identifier) {
      return false;
    }
    const value = normalize(identifier);
    return value.length >= 2 && input.includes(` ${value} `);
  });
}
