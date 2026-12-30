import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { access, open, readFile, stat, unlink } from "node:fs/promises";
import { basename, dirname, extname } from "node:path";
import { HttpError, type RequestOptions } from "@corely/api-client";
import {
  FINANCE_SUPPORTING_DOCUMENT_UPLOAD_MAX_BYTES,
  FinanceDocumentDetailSchema,
  FinanceDocumentDownloadSchema,
  FinanceDocumentFileSchema,
  FinanceDocumentListQuerySchema,
  FinanceDocumentListSchema,
  FinanceDocumentSourceSchema,
  FinanceInboxSourceSchema,
  FinanceRecordHistorySchema,
  FinanceSupportingDocumentUploadSchema,
  ListFinanceRegisterInputSchema,
  ListFinanceRegisterOutputSchema,
  PrepareVendorBillExportSchema,
  VendorBillExportBatchSchema,
} from "@corely/contracts";
import { CliError } from "./errors";
import { uploadKeyHint, uploadKeyPattern } from "./upload-key";

type Options = Record<string, unknown> & { workspace?: string; json?: boolean };
type FinanceApi = (path: string, options?: Omit<RequestOptions, "url">) => Promise<unknown>;
type Target = { type: string; id: string };
type Command =
  | { kind: "register-list"; query: URLSearchParams }
  | { kind: "register-get"; target: Target }
  | { kind: "documents-list"; query: URLSearchParams }
  | { kind: "documents-show"; target: Target }
  | { kind: "download"; target: Target; fileId: string; output: string }
  | { kind: "upload"; target: Target; file: string; key?: string }
  | { kind: "export"; billIds: string[]; output: string; key?: string };

const idPattern = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/;
const registerFlags = [
  "source",
  "action",
  "q",
  "from-date",
  "to-date",
  "status",
  "review-status",
  "date-field",
  "order",
  "page-size",
  "cursor",
  "overdue",
] as const;
const documentFlags = [
  "source",
  "q",
  "supplier",
  "category",
  "from-date",
  "to-date",
  "audience",
  "page-size",
  "cursor",
] as const;
const contentTypes: Record<string, string> = {
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
};
const maxDownloadBytes = 60 * 1024 * 1024;
const longRequest = () => ({ signal: AbortSignal.timeout(60_000), retry: { maxAttempts: 1 } });

export const financeRegisterHelp = `Finance register and documents (requires --workspace <id-or-slug>, supports --json)
  corely finance register list [--source <vendor-bill|receipt-draft|expense|claim>]
    [--q <text>] [--action <action>] [--status <open|settled|not-due|exception>]
    [--overdue] [--review-status <status>] [--date-field <received|document|due>]
    [--from-date <YYYY-MM-DD>] [--to-date <YYYY-MM-DD>] [--order <newest|oldest>]
    [--page-size <1-50>] [--cursor <cursor>]
  corely finance register get <source:id>
  corely finance register export <bill-id> [...] --output <new.zip> --yes [--idempotency-key <key>]
  corely finance documents list [--source <supplier|expense|claim|invoice>] [--q <text>]
    [--supplier <id>] [--category <category>] [--audience <mine|review|bookkeeping>]
    [--from-date <YYYY-MM-DD>] [--to-date <YYYY-MM-DD>] [--page-size <1-25>] [--cursor <cursor>]
  corely finance documents show <source:id>
  corely finance documents download <source:id> <file-id> --output <new-file>
  corely finance documents upload <supplier:id|expense:manual:id> <file> --yes [--upload-key <key>]`;

const usage = (message: string): never => {
  throw new CliError("USAGE", message);
};
const normalized = (value?: string) => value?.toUpperCase().replaceAll("-", "_");
const option = (options: Options, name: string) => {
  const value = options[name];
  return typeof value === "string" ? value : undefined;
};

function restrict(options: Options, allowed: readonly string[]) {
  for (const [key, value] of Object.entries(options)) {
    if (value !== undefined && !["json", "workspace", ...allowed].includes(key)) {
      usage(`--${key} is unavailable for this finance command.`);
    }
  }
}

function target(value: string | undefined, register: boolean): Target {
  const separator = value?.indexOf(":") ?? -1;
  const type = value?.slice(0, separator);
  const id = value?.slice(separator + 1);
  const parsed = register
    ? FinanceInboxSourceSchema.safeParse(normalized(type))
    : FinanceDocumentSourceSchema.safeParse(type);
  if (separator <= 0 || !id || !idPattern.test(id) || !parsed.success) {
    return usage("Use an explicit source:id for the record.");
  }
  return { type: parsed.data, id };
}

function queryParams(input: Record<string, unknown>) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(input)) {
    if (value !== undefined) {
      params.set(key, String(value));
    }
  }
  return params;
}

function outputPath(options: Options) {
  return option(options, "output")?.trim() || usage("Use --output <new-file>.");
}

function commandKey(options: Options, flag: string) {
  const key = option(options, flag);
  if (key !== undefined && !uploadKeyPattern.test(key)) {
    return usage(uploadKeyHint.replaceAll("--upload-key", `--${flag}`));
  }
  return key;
}

function confirm(options: Options, message: string) {
  if (options.yes !== true) {
    throw new CliError("CONFIRMATION_REQUIRED", message);
  }
}

export const isFinanceRegisterCommand = ([group, resource, action]: string[]) =>
  group === "finance" &&
  (resource === "register" ||
    (resource === "documents" && ["list", "show", "download", "upload"].includes(action)));

export function parseFinanceRegisterCommand(positionals: string[], options: Options): Command {
  if (!options.workspace?.trim()) {
    return usage("Select the target explicitly with --workspace <id-or-slug>.");
  }
  const [, resource, action, ...args] = positionals;
  if (resource === "register") {
    if (action === "list" && args.length === 0) {
      restrict(options, registerFlags);
      const request = ListFinanceRegisterInputSchema.safeParse({
        source: normalized(option(options, "source")),
        action: normalized(option(options, "action")),
        status: normalized(option(options, "status")),
        reviewStatus: normalized(option(options, "review-status")),
        dateField: normalized(option(options, "date-field")),
        order: normalized(option(options, "order")),
        overdueOnly: options.overdue === true ? "true" : undefined,
        fromDate: option(options, "from-date"),
        toDate: option(options, "to-date"),
        q: option(options, "q"),
        cursor: option(options, "cursor"),
        pageSize: option(options, "page-size"),
      });
      if (!request.success) {
        return usage(request.error.issues[0]?.message ?? "Invalid register filters.");
      }
      return { kind: "register-list", query: queryParams(request.data) };
    }
    if (action === "get" && args.length === 1) {
      restrict(options, []);
      return { kind: "register-get", target: target(args[0], true) };
    }
    if (action === "export" && args.length) {
      restrict(options, ["output", "yes", "idempotency-key"]);
      confirm(options, "Use --yes to prepare and record this accounting export in Corely.");
      const input = PrepareVendorBillExportSchema.safeParse({ billIds: args });
      if (!input.success || args.some((id) => !idPattern.test(id))) {
        return usage("Choose one to five supplier bill IDs.");
      }
      return {
        kind: "export",
        billIds: input.data.billIds,
        output: outputPath(options),
        key: commandKey(options, "idempotency-key"),
      };
    }
  }
  if (resource === "documents") {
    if (action === "list" && args.length === 0) {
      restrict(options, documentFlags);
      const request = FinanceDocumentListQuerySchema.safeParse({
        source: option(options, "source"),
        search: option(options, "q"),
        category: option(options, "category"),
        supplierId: option(options, "supplier"),
        audience: option(options, "audience"),
        from: option(options, "from-date"),
        to: option(options, "to-date"),
        cursor: option(options, "cursor"),
        pageSize: option(options, "page-size"),
      });
      if (!request.success) {
        return usage(request.error.issues[0]?.message ?? "Invalid document filters.");
      }
      return { kind: "documents-list", query: queryParams(request.data) };
    }
    if (action === "show" && args.length === 1) {
      restrict(options, []);
      return { kind: "documents-show", target: target(args[0], false) };
    }
    if (action === "download" && args.length === 2 && idPattern.test(args[1])) {
      restrict(options, ["output"]);
      return {
        kind: "download",
        target: target(args[0], false),
        fileId: args[1],
        output: outputPath(options),
      };
    }
    if (action === "upload" && args.length === 2) {
      restrict(options, ["yes", "upload-key"]);
      confirm(options, "Use --yes to attach this supporting file to the selected record.");
      const owner = target(args[0], false);
      if (
        owner.type !== "supplier" &&
        !(owner.type === "expense" && owner.id.startsWith("manual:"))
      ) {
        return usage("Attach supporting files to a supplier bill or an ordinary expense.");
      }
      return {
        kind: "upload",
        target: owner,
        file: args[1],
        key: commandKey(options, "upload-key"),
      };
    }
  }
  return usage("Run corely finance --help for register and document commands.");
}

const documentsPath = ({ type, id }: Target) => `finance/documents/${type}/${id}`;

async function save(response: Response, output: string) {
  if (!response.ok || !response.body) {
    throw new CliError("DOWNLOAD_FAILED", "Corely could not deliver the requested file.");
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) {
        break;
      }
      bytes += chunk.value.length;
      if (bytes > maxDownloadBytes) {
        await reader.cancel();
        throw new CliError("DOWNLOAD_FAILED", "The requested file exceeds the CLI download limit.");
      }
      chunks.push(chunk.value);
    }
  } finally {
    reader.releaseLock();
  }
  if (!bytes) {
    throw new CliError("DOWNLOAD_FAILED", "Corely delivered an empty file.");
  }
  const file = await open(output, "wx").catch(() =>
    usage("--output must be a new file in a writable folder.")
  );
  try {
    try {
      await file.writeFile(Buffer.concat(chunks, bytes));
    } finally {
      await file.close();
    }
  } catch {
    await unlink(output).catch(() => undefined);
    return usage("--output must be a new file in a writable folder.");
  }
  return { file: output, bytes };
}

async function checkNewOutput(output: string) {
  try {
    await access(dirname(output), constants.W_OK);
  } catch {
    return usage("--output must be a new file in a writable folder.");
  }
  try {
    await stat(output);
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return;
    }
    return usage("--output must be a new file in a writable folder.");
  }
  return usage("--output must be a new file in a writable folder.");
}

async function fetchFile(signed: string, fetcher: typeof fetch) {
  const url = new URL(signed);
  const local = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  if (
    url.username ||
    url.password ||
    (url.protocol !== "https:" && !(local && url.protocol === "http:"))
  ) {
    throw new CliError("DOWNLOAD_FAILED", "Corely returned an unsupported download location.");
  }
  try {
    return await fetcher(url, {
      credentials: "omit",
      redirect: "error",
      referrerPolicy: "no-referrer",
      signal: AbortSignal.timeout(60_000),
    });
  } catch {
    throw new CliError("DOWNLOAD_FAILED", "Corely could not deliver the requested file.");
  }
}

async function supportingFile(path: string) {
  const fileName = basename(path);
  const contentType = contentTypes[extname(fileName).toLowerCase()];
  if (!contentType) {
    return usage("Choose a PDF, PNG or JPEG as the supporting file.");
  }
  try {
    const info = await stat(path);
    if (
      info.isFile() &&
      info.size > 0 &&
      info.size <= FINANCE_SUPPORTING_DOCUMENT_UPLOAD_MAX_BYTES
    ) {
      const bytes = await readFile(path);
      if (bytes.length > 0 && bytes.length <= FINANCE_SUPPORTING_DOCUMENT_UPLOAD_MAX_BYTES) {
        return { fileName, contentType, base64: bytes.toString("base64") };
      }
    }
  } catch {
    // Keep host path details out of the error.
  }
  return usage("Choose a readable, nonempty supporting file of at most 2 MiB.");
}

export async function runFinanceRegisterCommand(
  command: Command,
  api: FinanceApi,
  fetcher: typeof fetch = fetch
) {
  switch (command.kind) {
    case "register-list":
      return ListFinanceRegisterOutputSchema.parse(
        await api(`finance-inbox/register?${command.query}`)
      );
    case "register-get": {
      const { type, id } = command.target;
      const query = queryParams({ source: type, recordId: id });
      const { items, sources } = ListFinanceRegisterOutputSchema.parse(
        await api(`finance-inbox/register?${query}`)
      );
      const sourceStatus = sources[FinanceInboxSourceSchema.parse(type)];
      if (sourceStatus === "FAILED") {
        throw new CliError("UPSTREAM_UNAVAILABLE", "Corely could not read that finance source.");
      }
      if (sourceStatus === "UNAVAILABLE") {
        throw new CliError(
          "ACCESS_DENIED",
          "That finance source is unavailable in this workspace."
        );
      }
      const record = items.find((item) => item.source === type && item.id === id);
      if (!record) {
        throw new CliError("NOT_FOUND", "Corely could not find that finance record.");
      }
      const historySource = type === "VENDOR_BILL" ? "supplier" : type === "CLAIM" ? "claim" : null;
      const history = historySource
        ? FinanceRecordHistorySchema.parse(
            await api(`finance/documents/${historySource}/${id}/history`)
          )
        : null;
      return { record, history };
    }
    case "documents-list":
      return FinanceDocumentListSchema.parse(await api(`finance/documents?${command.query}`));
    case "documents-show":
      return FinanceDocumentDetailSchema.parse(await api(documentsPath(command.target)));
    case "download": {
      await checkNewOutput(command.output);
      const { url } = FinanceDocumentDownloadSchema.parse(
        await api(`${documentsPath(command.target)}/files/${command.fileId}`)
      );
      try {
        return await save(await fetchFile(url, fetcher), command.output);
      } catch (error) {
        if (error instanceof CliError) {
          throw error;
        }
        throw new CliError("DOWNLOAD_FAILED", "Corely could not deliver the requested file.");
      }
    }
    case "upload": {
      const key = command.key ?? randomUUID();
      const input = FinanceSupportingDocumentUploadSchema.safeParse({
        ...(await supportingFile(command.file)),
        confirmed: true,
        idempotencyKey: key,
      });
      if (!input.success) {
        return usage("Choose a supported file with a filename of at most 255 characters.");
      }
      if (!command.key) {
        process.stderr.write(`Upload retry key: --upload-key ${key}\n`);
      }
      try {
        const file = await api(`${documentsPath(command.target)}/supporting-files`, {
          ...longRequest(),
          method: "POST",
          body: input.data,
          idempotencyKey: key,
        });
        return { file: FinanceDocumentFileSchema.parse(file) };
      } catch (error) {
        const unconfirmed =
          error instanceof HttpError
            ? [null, 502, 503, 504].includes(error.status)
            : error instanceof DOMException ||
              error instanceof TypeError ||
              error instanceof SyntaxError;
        if (unconfirmed) {
          throw new CliError(
            "UPSTREAM_UNAVAILABLE",
            `Corely did not confirm the upload. Rerun with --upload-key ${key}.`
          );
        }
        throw error;
      }
    }
    case "export": {
      await checkNewOutput(command.output);
      const key = command.key ?? randomUUID();
      if (!command.key) {
        process.stderr.write(`Export retry key: --idempotency-key ${key}\n`);
      }
      const batch = VendorBillExportBatchSchema.parse(
        await api("purchasing/vendor-bill-exports", {
          ...longRequest(),
          method: "POST",
          body: { billIds: command.billIds },
          idempotencyKey: key,
        })
      );
      if (!batch.rows.length) {
        return { batchId: batch.id, skipped: batch.skipped, file: null };
      }
      const archive = (await api(`purchasing/vendor-bill-exports/${batch.id}/archive`, {
        ...longRequest(),
        method: "POST",
        parseJson: false,
      })) as Response;
      return {
        batchId: batch.id,
        skipped: batch.skipped,
        ...(await save(archive, command.output)),
      };
    }
  }
}
