import { HttpError, type RequestOptions } from "@corely/api-client";
import {
  FinanceInboxSourceSchema,
  ListFinanceInboxInputSchema,
  ListFinanceInboxOutputSchema,
  type FinanceInboxItem,
  type FinanceInboxSource,
  type ListFinanceInboxInput,
} from "@corely/contracts";
import { CliError, terminalLabel } from "./errors";

export const financeInboxHelp = `Finance inbox (each command requires --workspace <id-or-slug> and supports --json)
  corely finance inbox list [--source <vendor-bill|receipt-draft|expense|claim>]
    [--action <action>] [--from-date <YYYY-MM-DD>] [--to-date <YYYY-MM-DD>]
    [--page-size <1-50>] [--cursor <cursor>]
  corely finance inbox get <source:id>

Actions: complete-draft, review, correct, post-bill, record-payment, reconcile, export.`;

type FinanceInboxApi = (route: string, options?: Omit<RequestOptions, "url">) => Promise<unknown>;
type Target = { source: FinanceInboxSource; id: string };
type Command = { query: ListFinanceInboxInput; target?: Target };
type ListFlags = {
  source?: string;
  action?: string;
  "from-date"?: string;
  "to-date"?: string;
  "page-size"?: string;
  cursor?: string;
};
const listFlags = ["source", "action", "from-date", "to-date", "page-size", "cursor"] as const;
export const financeInboxOnlyFlags = ["action", "from-date", "to-date"] as const;
export const financeInboxSharedFlags = new Set<string>(["source", "page-size", "cursor"]);
const sourceName = (source: string) => source.toLowerCase().replaceAll("_", "-");
const enumValue = (value?: string) => value?.toUpperCase().replaceAll("-", "_");
const invalid = (message: string): never => {
  throw new CliError("USAGE", message);
};

export function parseFinanceInboxCommand(
  positionals: string[],
  options: ListFlags & { workspace?: string; json?: boolean }
): Command {
  const [, resource, action, arg, ...extra] = positionals;
  if (resource !== "inbox" || (action !== "list" && action !== "get") || extra.length) {
    return invalid("Run corely finance inbox list or corely finance inbox get <source:id>.");
  }
  if (!options.workspace?.trim()) {
    return invalid("Select the target explicitly with --workspace <id-or-slug>.");
  }
  const allowed = new Set<string>(["workspace", "json", ...(action === "list" ? listFlags : [])]);
  for (const [key, value] of Object.entries(options)) {
    if (value !== undefined && !allowed.has(key)) {
      return invalid(`--${key} is unavailable for finance inbox ${action}.`);
    }
  }

  let target: Target | undefined;
  if (action === "get") {
    const separator = arg?.indexOf(":") ?? -1;
    const source = FinanceInboxSourceSchema.safeParse(enumValue(arg?.slice(0, separator)));
    const id = arg?.slice(separator + 1);
    if (separator <= 0 || !source.success || !id || !/^[^\s\u0000-\u001f\u007f]+$/.test(id)) {
      return invalid("Use a source-qualified reference such as vendor-bill:synthetic-01.");
    }
    target = { source: source.data, id };
  } else if (arg !== undefined) {
    return invalid("Pass list filters as flags. Run corely finance --help.");
  }

  const parsed = ListFinanceInboxInputSchema.safeParse(
    target
      ? { source: target.source, recordId: target.id, pageSize: 1 }
      : {
          source: enumValue(options.source),
          action: enumValue(options.action),
          fromDate: options["from-date"],
          toDate: options["to-date"],
          pageSize: options["page-size"],
          cursor: options.cursor,
        }
  );
  if (!parsed.success) {
    return invalid(
      "Check the source, action, date range, page size or cursor. Run corely finance --help."
    );
  }
  return { query: parsed.data, target };
}

function safeItem(item: FinanceInboxItem) {
  if (!item.revision) {
    throw new CliError(
      "UNSUPPORTED_SERVER",
      "This Corely server does not provide finance inbox revisions."
    );
  }
  return {
    ref: `${sourceName(item.source)}:${item.id}`,
    source: item.source,
    revision: item.revision,
    label: item.label === null ? null : terminalLabel(item.label),
    counterparty: item.counterparty === null ? null : terminalLabel(item.counterparty),
    date: item.date,
    amountMinor: item.amountMinor,
    outstandingMinor: item.outstandingMinor ?? null,
    currency: item.currency,
    amountScale: item.amountScale,
    nextAction: item.nextAction,
    responsibleRole: item.responsibleRole,
    overdue: item.overdue,
    reviewStatus: item.reviewStatus,
    paymentStatus: item.paymentStatus,
    filingStatus: item.filingStatus,
  };
}

function line(item: ReturnType<typeof safeItem>) {
  const amount =
    item.amountMinor === null
      ? "amount unavailable"
      : `${item.amountMinor} ${item.currency ?? "currency unavailable"} (scale ${item.amountScale})`;
  const status = [
    `review ${sourceName(item.reviewStatus)}`,
    item.paymentStatus && `payment ${sourceName(item.paymentStatus)}`,
    item.filingStatus && `accounting export ${sourceName(item.filingStatus)}`,
    item.outstandingMinor !== null && `outstanding ${item.outstandingMinor}`,
    item.overdue && "overdue",
  ]
    .filter(Boolean)
    .join("; ");
  return [
    terminalLabel(item.ref),
    sourceName(item.nextAction),
    item.label ?? item.counterparty ?? "",
    item.date,
    amount,
    status,
  ]
    .filter(Boolean)
    .join("\t");
}

export async function runFinanceInboxCommand(command: Command, api: FinanceInboxApi) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(command.query)) {
    if (value !== undefined) params.set(key, String(value));
  }
  let payload: unknown;
  try {
    payload = await api(`finance-inbox?${params}`);
  } catch (error) {
    if (error instanceof HttpError) {
      if (error.status === 404 || (command.target && error.status === 400)) {
        throw new CliError(
          "UNSUPPORTED_SERVER",
          "This Corely server does not support the finance inbox CLI."
        );
      }
      if (error.status === 400 && command.query.cursor) {
        throw new CliError(
          "INVALID_CURSOR",
          "Start a new finance inbox list with the current workspace and filters."
        );
      }
      if ([null, 502, 503, 504].includes(error.status)) {
        throw new CliError("UPSTREAM_UNAVAILABLE", "The finance inbox is temporarily unavailable.");
      }
    }
    throw error;
  }
  const parsed = ListFinanceInboxOutputSchema.safeParse(payload);
  if (!parsed.success) {
    throw new CliError(
      "UNSUPPORTED_SERVER",
      "This Corely server returned an unsupported finance inbox response."
    );
  }
  const { items, sources, nextCursor } = parsed.data;

  if (command.target) {
    const { source, id } = command.target;
    if (sources[source] === "UNAVAILABLE") {
      throw new CliError(
        "ACCESS_DENIED",
        "The requested finance inbox source is unavailable for this workspace or role."
      );
    }
    if (sources[source] === "FAILED") {
      throw new CliError(
        "UPSTREAM_UNAVAILABLE",
        "The requested finance inbox source could not be loaded."
      );
    }
    const match = items.find((item) => item.source === source && item.id === id);
    if (!match) {
      throw new CliError(
        "NOT_FOUND",
        "That record is not in this workspace's visible finance inbox."
      );
    }
    const item = safeItem(match);
    return { data: { item }, display: line(item) };
  }

  const summary = Object.entries(sources)
    .map(([source, status]) => `${sourceName(source)}: ${sourceName(status)}`)
    .join(" · ");
  const results = items.map(safeItem);
  const partial = Object.values(sources).includes("FAILED");
  const sourceUnavailable = command.query.source && sources[command.query.source] === "UNAVAILABLE";
  return {
    data: { sources, partial, items: results, nextCursor },
    display: [
      summary,
      ...(results.length
        ? results.map(line)
        : [
            partial
              ? "No records returned from the available sources."
              : sourceUnavailable
                ? "The selected source is unavailable."
                : "No matching records on this page.",
          ]),
      nextCursor ? `Next cursor: ${nextCursor}` : "",
    ]
      .filter(Boolean)
      .join("\n"),
  };
}
