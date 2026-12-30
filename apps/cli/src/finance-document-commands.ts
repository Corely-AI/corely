import { createHash, randomUUID } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { basename, extname } from "node:path";
import { HttpError, type RequestOptions } from "@corely/api-client";
import {
  FinanceCliBillUploadResultSchema,
  FinanceDocumentFieldsSchema,
  FinanceDocumentRouteSchema,
  FinanceDocumentRoutingDetailsSchema,
  FinanceDocumentRoutingPreviewSchema,
  FinanceDocumentRoutingResultSchema,
  FinanceDocumentRoutingSourceSchema,
  FinanceDocumentSubmissionSchema,
  FinanceDocumentSubmissionResultSchema,
  VendorBillUploadKeySchema,
} from "@corely/contracts";
import { z } from "zod";
import { readCommandData } from "./command-data";
import { CliError } from "./errors";

type Options = {
  workspace?: string;
  yes?: boolean;
  data?: string;
  revision?: string;
  "upload-key"?: string;
  "idempotency-key"?: string;
};
type CliApi = (path: string, options?: Omit<RequestOptions, "url">) => Promise<unknown>;
type Source = { kind: z.infer<typeof FinanceDocumentRoutingSourceSchema>; id: string };
type Command =
  | { action: "upload" | "recover"; value: string }
  | { action: "preview" | "route" | "submit"; source: Source };
const mediaTypes = {
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".xml": "application/xml",
} as const;
// Leave room for multipart framing within the Backoffice ingress's 4 MB body cap.
const cliSupplierUploadMaxBytes = 3 * 1024 * 1024;
const cliUploadPath = "purchasing/vendor-bills/cli-upload";
const editsSchema = z
  .object({
    payer: FinanceDocumentRouteSchema,
    fields: FinanceDocumentFieldsSchema.partial().optional(),
    details: FinanceDocumentRoutingDetailsSchema.optional(),
  })
  .strict();

export const financeDocumentHelp = `Finance documents (requires --workspace <id-or-slug>, supports --json)
  corely purchasing bills upload <file> [--upload-key <key>]
  corely purchasing bills recover <key>
  corely finance documents preview <VENDOR_BILL:id|RECEIPT_DRAFT:id>
  corely finance documents route <source> --revision <revision> --data @file [--idempotency-key <key>] --yes
  corely finance documents submit <source> --revision <revision> [--idempotency-key <key>] --yes
      Use --data - for JSON on stdin. Preview again after routing before submitting.`;

function usage(message: string): never {
  throw new CliError("USAGE", message);
}

export const isFinanceDocumentCommand = ([group, resource]: string[]) =>
  (group === "finance" && resource === "documents") ||
  (group === "purchasing" && resource === "bills");

export function parseFinanceDocumentCommand(positionals: string[], options: Options): Command {
  const [group, , action, value, ...unexpected] = positionals;
  if (!options.workspace?.trim()) {
    return usage("Select the target explicitly with --workspace <id-or-slug>.");
  }
  if (!value || unexpected.length) {
    return usage("Pass one file, upload key or source-qualified document ID.");
  }
  if (group === "purchasing" && (action === "upload" || action === "recover")) {
    if (
      options.yes ||
      options.revision ||
      options.data ||
      options["idempotency-key"] ||
      (action === "recover" && options["upload-key"] !== undefined)
    ) {
      return usage("Use only --workspace, --json and the upload key options for supplier uploads.");
    }
    const key = action === "recover" ? value : options["upload-key"];
    if (key !== undefined && !VendorBillUploadKeySchema.safeParse(key).success) {
      return usage("Use the 64-character supplier upload key.");
    }
    return { action, value };
  }
  if (group !== "finance" || (action !== "preview" && action !== "route" && action !== "submit")) {
    return usage("Unknown finance document command. Run corely --help.");
  }
  const [kind, id, ...extra] = value.split(":");
  const source = FinanceDocumentRoutingSourceSchema.safeParse(kind);
  if (!source.success || !id || !/^[A-Za-z0-9_-]{1,160}$/.test(id) || extra.length) {
    return usage("Use VENDOR_BILL:<id> or RECEIPT_DRAFT:<id>.");
  }
  if (options["upload-key"] !== undefined) {
    return usage("--upload-key is only available for uploads.");
  }
  if (action !== "route" && options.data !== undefined) {
    return usage("--data is only available for finance documents route.");
  }
  if (action === "route" && !options.data) {
    return usage("Pass the payer decision with --data @file or --data -.");
  }
  if (action !== "preview") {
    if (!options.yes) {
      return usage("Pass --yes to confirm this document action.");
    }
    if (
      !FinanceDocumentSubmissionSchema.safeParse({
        revision: options.revision,
        idempotencyKey: options["idempotency-key"] ?? "generated",
      }).success
    ) {
      return usage("Use the exact --revision from preview and a header-safe idempotency key.");
    }
  } else if (options.yes || options.revision || options["idempotency-key"]) {
    return usage("Preview does not accept confirmation or retry flags.");
  }
  return { action, source: { kind: source.data, id } };
}

function unconfirmed(error: unknown) {
  return error instanceof HttpError
    ? error.status === null || error.status >= 500
    : error instanceof DOMException ||
        error instanceof TypeError ||
        error instanceof SyntaxError ||
        error instanceof z.ZodError;
}

async function supplierUpload(path: string, options: Options, api: CliApi) {
  const filename = basename(path);
  const extension = extname(filename).toLowerCase() as keyof typeof mediaTypes;
  const mediaType = mediaTypes[extension];
  if (!mediaType) {
    return usage("Choose a supplier PDF, PNG, JPEG or supported invoice XML.");
  }
  let bytes: Buffer;
  try {
    const file = await stat(path);
    if (!file.isFile() || !file.size || file.size > cliSupplierUploadMaxBytes) {
      throw new Error();
    }
    bytes = await readFile(path);
  } catch {
    return usage("Choose a readable, nonempty supplier document up to 3 MiB.");
  }
  if (!bytes.length || bytes.length > cliSupplierUploadMaxBytes) {
    return usage("Choose a readable, nonempty supplier document up to 3 MiB.");
  }
  const key = createHash("sha256").update(bytes).digest("hex");
  if (options["upload-key"] !== undefined && options["upload-key"] !== key) {
    return usage("The upload key does not match the selected file.");
  }
  const upload = new FormData();
  upload.append("file", new Blob([new Uint8Array(bytes)], { type: mediaType }), filename);
  if (options["upload-key"] === undefined) {
    process.stderr.write("Supplier upload recovery key: " + key + "\n");
  }
  try {
    const result = await api(cliUploadPath, {
      method: "POST",
      body: upload,
      idempotencyKey: key,
      signal: AbortSignal.timeout(60_000),
      retry: { maxAttempts: 1 },
    });
    return { source: "VENDOR_BILL:" + FinanceCliBillUploadResultSchema.parse(result).id };
  } catch (error) {
    if (unconfirmed(error)) {
      throw new CliError(
        "UPSTREAM_UNAVAILABLE",
        "Check the upload with corely purchasing bills recover " + key + "."
      );
    }
    throw error;
  }
}

export async function runFinanceDocumentCommand(command: Command, options: Options, api: CliApi) {
  if ("value" in command) {
    if (command.action === "upload") {
      return supplierUpload(command.value, options, api);
    }
    const result = FinanceCliBillUploadResultSchema.parse(
      await api(cliUploadPath + "/" + command.value)
    );
    return { source: "VENDOR_BILL:" + result.id };
  }
  const path = "finance-inbox/documents/cli/" + command.source.kind + "/" + command.source.id;
  const preview = FinanceDocumentRoutingPreviewSchema.parse(await api(path + "/routing"));
  if (command.action === "preview") {
    const { evidence, ...decision } = preview;
    return {
      ...decision,
      evidence: { mediaType: evidence.mediaType, sizeBytes: evidence.sizeBytes },
    };
  }
  const retrySubmission = command.action === "submit" && options["idempotency-key"] !== undefined;
  if (options.revision !== preview.revision && !retrySubmission) {
    throw new CliError("CONFLICT", "The document changed. Preview it again before confirming.");
  }
  const idempotencyKey = options["idempotency-key"] ?? randomUUID();
  const identity = { revision: options.revision ?? preview.revision, idempotencyKey };
  let body: object = identity;
  if (command.action === "route") {
    if (!options.data) {
      return usage("Pass the payer decision with --data @file or --data -.");
    }
    const edits = editsSchema.safeParse(await readCommandData(options.data));
    if (!edits.success) {
      return usage("Use a supported payer, document fields and permitted details in --data.");
    }
    body = {
      ...identity,
      payer: edits.data.payer,
      fields: { ...preview.suggested, ...edits.data.fields },
      details: edits.data.details,
    };
  }
  if (!options["idempotency-key"]) {
    process.stderr.write("Document retry key: --idempotency-key " + idempotencyKey + "\n");
  }
  try {
    const suffix = command.action === "route" ? "/routing" : "/submit";
    const raw = await api(path + suffix, {
      method: "POST",
      body,
      idempotencyKey,
      retry: { maxAttempts: 1 },
    });
    return command.action === "route"
      ? FinanceDocumentRoutingResultSchema.parse(raw)
      : FinanceDocumentSubmissionResultSchema.parse(raw);
  } catch (error) {
    if (unconfirmed(error)) {
      throw new CliError(
        "UPSTREAM_UNAVAILABLE",
        command.action === "submit"
          ? "Corely did not confirm submission. Retry with the original revision and idempotency key. If the retry conflicts, check the owning record."
          : "Corely did not confirm the command. Preview the document. If its revision is still current, retry with the original input and idempotency key."
      );
    }
    throw error;
  }
}
