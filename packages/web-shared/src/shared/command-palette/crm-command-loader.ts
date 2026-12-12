import { crmSearchApi } from "../../lib/crm-search-api";
import type { CommandLoader } from "./use-async-commands";
export function createCrmCommandLoader(labels: {
  type: (type: string) => string;
  untitled: string;
  more: string;
}): CommandLoader {
  return async (query, signal) => {
    const result = await crmSearchApi.search({ q: query, limit: 10 }, signal);
    const commands = result.items.map((record) => ({
      id: "crm-record:" + JSON.stringify(record.target),
      title: record.title || labels.untitled,
      subtitle: [labels.type(record.target.type), record.context || record.subtitle]
        .filter(Boolean)
        .join(" · "),
      group: "CrmRecords",
      persistRecent: false,
      run: async ({ navigate }: { navigate: (href: string) => void }) => {
        const current = await crmSearchApi.resolve(record.target);
        navigate(current.href);
      },
    }));
    if (result.hasMore) {
      commands.push({
        id: "crm-search:more",
        title: labels.more,
        subtitle: "",
        group: "CrmRecords",
        persistRecent: false,
        run: async ({ navigate }) => {
          navigate("/crm/search?" + new URLSearchParams({ q: query }));
        },
      });
    }
    return commands;
  };
}
