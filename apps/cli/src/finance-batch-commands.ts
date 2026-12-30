import type { HttpError, RequestOptions } from "@corely/api-client";
import {
  CliConfirmPaymentBatchSchema,
  CliPaymentBatchDetailSchema,
  CliPaymentBatchDraftSchema,
  CliPaymentBatchListSchema,
  CliPaymentBatchPreviewSchema,
  CliPaymentEvidenceResultSchema,
  CreatePaymentBatchSchema,
  PaymentBatchHistoryQuerySchema,
  PaymentBatchPreviewInputSchema,
  type PaymentBatchSelection,
  type PaymentBatchSource,
} from "@corely/contracts";
import { readCommandData } from "./command-data";
import { outcomeUnknown } from "./crm-commands";
import { CliError, terminalLabel } from "./errors";

const endpoint = "finance/cli/payment-batches";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const sourcePattern = /^(BILL|CLAIM):([A-Za-z0-9_-]{1,128})(?:@([0-9a-f]{64}))?$/;
const keyPattern = /^[A-Za-z0-9_.:-]{1,128}$/;
const sourceKey = ({ kind, id }: PaymentBatchSource) => `${kind}:${id}`;
const sourceLabel = (source: PaymentBatchSource) => terminalLabel(sourceKey(source));

type Options = {
  workspace?: string;
  cursor?: string;
  sources?: string;
  selection?: string;
  data?: string;
  yes?: boolean;
  "idempotency-key"?: string;
};
type Command =
  | { kind: "list"; cursor?: string }
  | { kind: "get"; id: string }
  | { kind: "preview"; sources: PaymentBatchSource[] }
  | { kind: "create"; lines: PaymentBatchSelection[]; key: string }
  | { kind: "settlement-preview"; id: string; data: string }
  | { kind: "settlement-record"; id: string; data: string; key: string };
type Api = (path: string, options?: Omit<RequestOptions, "url">) => Promise<unknown>;

export const financeBatchHelp = `Finance payment batches (each command requires --workspace <id-or-slug> and supports --json)
  corely finance batches list [--cursor <cursor>]
  corely finance batches get <batch-id>
  corely finance batches preview --sources <BILL:id,CLAIM:id>
  corely finance batches create --selection <BILL:id@revision,CLAIM:id@revision> --idempotency-key <key> --yes
  corely finance batches settlement preview <batch-id> --data <json|@file|->
  corely finance batches settlement record <batch-id> --data <json|@file|-> --idempotency-key <key> --yes

Only record evidence of payments already confirmed outside Corely. Open the Backoffice link for review and handoff.`;

function usage(message: string): never {
  throw new CliError("USAGE", message);
}

function checkOptions(options: Options, permitted: string[]) {
  for (const [name, value] of Object.entries(options)) {
    if (value !== undefined && !["workspace", "json", ...permitted].includes(name)) {
      usage(`--${name} is unavailable for this finance command.`);
    }
  }
}

function mutationKey(options: Options) {
  if (!options.yes || !options["idempotency-key"] || !keyPattern.test(options["idempotency-key"])) {
    return usage("Pass --yes and a stable --idempotency-key after reviewing the preview.");
  }
  return options["idempotency-key"];
}

function parseReferences(
  value: string | undefined,
  revisions: boolean
): Array<{ source: PaymentBatchSource; revision?: string }> {
  if (!value) {
    return usage(
      revisions
        ? "Select reviewed records with --selection."
        : "Choose source records with --sources."
    );
  }
  return value.split(",").map((raw) => {
    const parsed = sourcePattern.exec(raw.trim());
    const kind = parsed?.[1];
    const id = parsed?.[2];
    const revision = parsed?.[3];
    if ((kind !== "BILL" && kind !== "CLAIM") || !id || Boolean(revision) !== revisions) {
      return usage(
        revisions
          ? "Use comma-separated BILL:id@revision or CLAIM:id@revision."
          : "Use comma-separated BILL:id or CLAIM:id."
      );
    }
    return { source: { kind, id }, revision };
  });
}

export function parseFinanceBatchCommand(positionals: string[], options: Options): Command {
  if (!options.workspace?.trim()) {
    return usage("Select the target explicitly with --workspace <id-or-slug>.");
  }
  const [, resource, action, argument, target, ...rest] = positionals;
  if (resource !== "batches" || rest.length) {
    return usage("Run corely finance --help for payment batch commands.");
  }
  if (action === "list" && !argument) {
    checkOptions(options, ["cursor"]);
    const query = PaymentBatchHistoryQuerySchema.safeParse({ cursor: options.cursor });
    if (!query.success) {
      return usage("Use the cursor from the previous batch page.");
    }
    return { kind: "list", cursor: query.data.cursor };
  }
  if (action === "get" && argument && uuid.test(argument) && !target) {
    checkOptions(options, []);
    return { kind: "get", id: argument };
  }
  if (action === "preview" && !argument) {
    checkOptions(options, ["sources"]);
    const sources = parseReferences(options.sources, false).map(({ source }) => source);
    if (!PaymentBatchPreviewInputSchema.safeParse({ sources }).success) {
      return usage("Choose from one to thirty unique source records.");
    }
    return { kind: "preview", sources };
  }
  if (action === "create" && !argument) {
    checkOptions(options, ["selection", "yes", "idempotency-key"]);
    const key = mutationKey(options);
    const parsed = CreatePaymentBatchSchema.safeParse({
      lines: parseReferences(options.selection, true),
    });
    if (!parsed.success) {
      return usage("Choose from one to thirty unique reviewed source records.");
    }
    return { kind: "create", lines: parsed.data.lines, key };
  }
  if (action === "settlement" && target && uuid.test(target) && options.data) {
    if (argument === "preview") {
      checkOptions(options, ["data"]);
      return { kind: "settlement-preview", id: target, data: options.data };
    }
    if (argument === "record") {
      checkOptions(options, ["data", "yes", "idempotency-key"]);
      return {
        kind: "settlement-record",
        id: target,
        data: options.data,
        key: mutationKey(options),
      };
    }
  }
  return usage("Invalid finance batch command. Run corely finance --help.");
}

async function evidence(value: string) {
  const parsed = CliConfirmPaymentBatchSchema.safeParse(await readCommandData(value));
  if (!parsed.success) {
    return usage(
      "Use a batch version and unique CONFIRM actions with source, revision, date, reference, amountMinor and currency."
    );
  }
  return parsed.data;
}

async function mutate<T>(submit: () => Promise<T>) {
  try {
    return await submit();
  } catch (error) {
    if (outcomeUnknown(error)) {
      throw new CliError(
        "OUTCOME_UNKNOWN",
        "Corely could not confirm the response. Inspect the batch and use the same request key and original input to recover this outcome."
      );
    }
    throw error;
  }
}

export function financeApiProblem(error: HttpError): CliError {
  switch (error.status) {
    case 401:
      return new CliError("AUTH_REQUIRED", "Sign-in expired. Run corely auth login again.");
    case 403:
      return new CliError(
        "ACCESS_DENIED",
        "Corely denied access to this workspace or finance operation."
      );
    case 404:
      if (
        typeof error.body === "object" &&
        error.body !== null &&
        "code" in error.body &&
        error.body.code === "NOT_FOUND"
      ) {
        return new CliError("FINANCE_UNAVAILABLE", "The batch is unavailable in this workspace.");
      }
      return new CliError(
        "UNSUPPORTED_SERVER",
        "Use a Corely instance with the Finance batch API and CLI ingress enabled."
      );
    case 409:
      return new CliError(
        "CONFLICT",
        "The batch, source revision or request key changed. Review the current batch before continuing."
      );
    case 400:
    case 422:
      return new CliError(
        "INVALID_REQUEST",
        "Corely rejected the finance request. Check the selection and expected input format."
      );
    case null:
    case 502:
    case 503:
    case 504:
      return new CliError(
        "UPSTREAM_UNAVAILABLE",
        "Corely did not answer in time. Try again in a moment."
      );
    default:
      return new CliError("REQUEST_FAILED", "Corely could not complete the finance request.");
  }
}

function batchLink(origin: string, id: string) {
  return new URL(`/finance/payment-batches/${encodeURIComponent(id)}`, origin).toString();
}

function showMinor(amount: number | null, scale: number | null, currency: string | null) {
  if (amount === null || scale === null || currency === null) {
    return "—";
  }
  const digits = String(amount).padStart(scale + 1, "0");
  return `${scale ? `${digits.slice(0, -scale)}.${digits.slice(-scale)}` : digits} ${terminalLabel(currency)}`;
}

function showPreview(data: ReturnType<typeof CliPaymentBatchPreviewSchema.parse>) {
  const lines = data.lines.map((line) =>
    [
      sourceLabel(line.source),
      line.state,
      showMinor(line.amountMinor, line.scale, line.currency),
      ...(line.holdReason ? [line.holdReason] : []),
      ...line.spendReasons,
      ...(line.revision ? [`revision=${terminalLabel(line.revision)}`] : []),
    ].join("\t")
  );
  const totals = data.subtotals.map(({ amountMinor, currency, scale }) =>
    showMinor(amountMinor, scale, currency)
  );
  return (
    [...lines, ...(totals.length ? ["Totals", ...totals] : [])].join("\n") || "No payment items."
  );
}

async function readBatch(api: Api, id: string) {
  return CliPaymentBatchDetailSchema.parse(await api(`${endpoint}/${id}`));
}

export async function runFinanceBatchCommand(command: Command, api: Api, origin: string) {
  switch (command.kind) {
    case "list": {
      const params = command.cursor ? `?${new URLSearchParams({ cursor: command.cursor })}` : "";
      const data = CliPaymentBatchListSchema.parse(await api(`${endpoint}${params}`));
      const lines = data.items.map(
        ({ id, version, status, lineCount }) =>
          `${id}\t${status}\tv${version}\t${lineCount} item(s)`
      );
      return {
        data,
        display:
          [
            ...lines,
            ...(data.nextCursor ? [`Next cursor ${terminalLabel(data.nextCursor)}`] : []),
          ].join("\n") || "No batches.",
      };
    }
    case "get": {
      const data = await readBatch(api, command.id);
      const backofficeUrl = batchLink(origin, command.id);
      const settled = data.reconciliation.lines.map((line) =>
        [
          sourceLabel(line.source),
          line.state,
          `outstanding ${showMinor(line.outstandingMinor, line.scale, line.currency)}`,
          `settled ${showMinor(line.settledMinor, line.scale, line.currency)}`,
          ...(line.scheduledOn ? [`scheduled ${line.scheduledOn}`] : []),
          ...(line.initiatedOn ? [`initiated ${line.initiatedOn}`] : []),
          ...(line.hasReversal ? ["reversal recorded"] : []),
          `revision=${terminalLabel(line.revision)}`,
        ].join("\t")
      );
      return {
        data: {
          ...data,
          review: { ...data.review, action: "BACKOFFICE", url: backofficeUrl },
          backofficeUrl,
        },
        display: [
          `Batch ${data.manifest.id} v${data.manifest.version} ${data.manifest.status}`,
          `Review and handoff ${backofficeUrl}`,
          `Review status ${data.review.status}`,
          `Message delivery ${data.delivery.status}${data.delivery.deliveredAt ? ` ${data.delivery.deliveredAt}` : ""}`,
          showPreview(data),
          ...settled,
        ].join("\n"),
      };
    }
    case "preview": {
      const data = CliPaymentBatchPreviewSchema.parse(
        await api(`${endpoint}/preview`, { method: "POST", body: { sources: command.sources } })
      );
      return { data, display: showPreview(data) };
    }
    case "create": {
      const data = await mutate(async () =>
        CliPaymentBatchDraftSchema.parse(
          await api(endpoint, {
            method: "POST",
            body: { lines: command.lines },
            idempotencyKey: command.key,
            retry: { maxAttempts: 1 },
          })
        )
      );
      const backofficeUrl = batchLink(origin, data.manifest.id);
      return {
        data: { ...data, backofficeUrl },
        display: `Draft ${data.manifest.id} v${data.manifest.version}\n${showPreview(data)}\nReview and handoff ${backofficeUrl}`,
      };
    }
    case "settlement-preview": {
      const input = await evidence(command.data);
      const batch = await readBatch(api, command.id);
      const current = new Map(
        batch.reconciliation.lines.map((line) => [sourceKey(line.source), line])
      );
      const prepared = new Map(batch.lines.map((line) => [sourceKey(line.source), line]));
      const entries = input.actions.flatMap((action) => {
        if (action.action !== "CONFIRM") {
          return [];
        }
        const key = sourceKey(action.source);
        const line = current.get(key);
        const preparationState = prepared.get(key)?.state;
        const stale =
          input.version !== batch.manifest.version ||
          Boolean(line && line.revision !== action.revision);
        const eligible =
          !stale &&
          batch.manifest.status === "DRAFT" &&
          // Settlement uses the current owner revision even when preparation needs a refresh.
          (preparationState === "READY" || preparationState === "STALE") &&
          line?.canConfirm &&
          action.amountMinor <= line.outstandingMinor &&
          action.currency === line.currency &&
          (!batch.latestConfirmationDate || action.date <= batch.latestConfirmationDate);
        return [
          {
            source: action.source,
            amountMinor: action.amountMinor,
            currency: action.currency,
            paidOn: action.date,
            scale: line?.scale ?? null,
            status: stale ? "STALE" : eligible ? "READY" : "UNRESOLVED",
          },
        ];
      });
      const display = entries
        .map(
          (item) =>
            `${sourceLabel(item.source)}\t${item.status}\t${showMinor(item.amountMinor, item.scale, item.currency)}\t${item.paidOn}`
        )
        .join("\n");
      return {
        data: { id: command.id, version: input.version, entries },
        display,
        exitCode: entries.some(({ status }) => status !== "READY") ? 3 : 0,
      };
    }
    case "settlement-record": {
      const input = await evidence(command.data);
      const result = await mutate(async () =>
        CliPaymentEvidenceResultSchema.parse(
          await api(`${endpoint}/${command.id}/reconciliation/confirm`, {
            method: "POST",
            body: input,
            idempotencyKey: command.key,
            retry: { maxAttempts: 1 },
            signal: AbortSignal.timeout(60_000),
          })
        )
      );
      const accepted = result.results.filter(({ outcome }) => outcome !== "REJECTED");
      const unresolved = result.results.filter(({ reason }) => reason === "UNRESOLVED");
      const stale = result.results.filter(({ reason }) => reason === "STALE");
      const display = result.results
        .map(({ source, outcome, reason }) => `${sourceLabel(source)}\t${reason ?? outcome}`)
        .join("\n");
      return {
        data: { id: command.id, accepted, unresolved, stale },
        display,
        exitCode: unresolved.length || stale.length ? 3 : 0,
      };
    }
  }
}
