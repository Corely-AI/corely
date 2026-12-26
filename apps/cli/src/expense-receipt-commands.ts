import { randomUUID } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { basename, extname } from "node:path";
import { HttpError, type RequestOptions } from "@corely/api-client";
import {
  EXPENSE_RECEIPT_UPLOAD_MAX_BYTES,
  ExpenseReceiptDraftSchema,
  ListExpenseReceiptDraftsSchema,
  UploadExpenseReceiptSchema,
  type ExpenseReceiptContentType,
  type ExpenseReceiptDraft,
} from "@corely/contracts";
import { CliError } from "./errors";
import { uploadKeyHint, uploadKeyPattern } from "./upload-key";

type Options = { workspace?: string; "upload-key"?: string; cursor?: string };
type ReceiptApi = (path: string, options?: Omit<RequestOptions, "url">) => Promise<unknown>;

const receiptPath = "expense-receipts";
const uploadTimeoutMs = 60_000;
const contentTypes: Record<string, ExpenseReceiptContentType> = {
  ".pdf": "application/pdf",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
};

export const expenseReceiptHelp = `Expense receipts (each command requires --workspace <id-or-slug> and supports --json)
  corely expenses receipts upload <file> [--upload-key <key>]
      Add a PDF, JPEG or PNG receipt of at most ${EXPENSE_RECEIPT_UPLOAD_MAX_BYTES / (1024 * 1024)} MiB to your receipt inbox
  corely expenses receipts list [--cursor <cursor>]
      List the receipts in your inbox`;

function usage(message: string): never {
  throw new CliError("USAGE", message);
}

function summary(draft: ExpenseReceiptDraft) {
  return {
    id: draft.id,
    filename: draft.filename,
    receivedAt: draft.receivedAt,
    status: draft.submittedExpenseId ? "SUBMITTED" : draft.claimantUserId ? "DRAFT" : "UNASSIGNED",
    merchant: draft.merchant,
    expenseDate: draft.expenseDate,
    amountCents: draft.amountCents,
    currency: draft.currency,
    category: draft.category,
  };
}

async function readReceipt(path: string) {
  try {
    const info = await stat(path);
    if (info.isFile() && info.size > 0 && info.size <= EXPENSE_RECEIPT_UPLOAD_MAX_BYTES) {
      const contents = await readFile(path);
      if (contents.length > 0 && contents.length <= EXPENSE_RECEIPT_UPLOAD_MAX_BYTES) {
        return contents;
      }
    }
  } catch {
    // Use the same error for unreadable files and paths that are not regular files.
  }
  return usage(
    `Use a readable, nonempty receipt file of at most ${EXPENSE_RECEIPT_UPLOAD_MAX_BYTES} bytes.`
  );
}

export function parseExpenseReceiptCommand(positionals: string[], options: Options) {
  const [, resource, action, arg, ...extra] = positionals;
  if (resource !== "receipts" || (action !== "upload" && action !== "list") || extra.length) {
    return usage("Unknown expenses command. Run corely --help.");
  }
  if (action === "list" ? arg !== undefined : !arg) {
    return usage("Invalid arguments for this expenses command. Run corely --help.");
  }
  if (action === "list" && options["upload-key"] !== undefined) {
    return usage("--upload-key is unavailable for expenses receipts list.");
  }
  if (action === "upload" && options.cursor !== undefined) {
    return usage("--cursor is unavailable for expenses receipts upload.");
  }
  // Checked before sign-in and any request, so a bad key never reaches the network.
  if (options["upload-key"] !== undefined && !uploadKeyPattern.test(options["upload-key"])) {
    return usage(uploadKeyHint);
  }
  if (!options.workspace?.trim()) {
    return usage("Select the target explicitly with --workspace <id-or-slug>.");
  }
  return { command: action, arg };
}

export async function runExpenseReceiptCommand(
  input: ReturnType<typeof parseExpenseReceiptCommand>,
  options: Options,
  api: ReceiptApi
) {
  if (input.command === "list") {
    const query = options.cursor ? `?after=${encodeURIComponent(options.cursor)}` : "";
    const { items, nextCursor } = ListExpenseReceiptDraftsSchema.parse(
      await api(`${receiptPath}${query}`)
    );
    return { items: items.map(summary), nextCursor };
  }

  const fileName = basename(input.arg);
  const contentType = contentTypes[extname(fileName).toLowerCase()];
  if (!contentType) {
    return usage("Choose a PDF, JPEG or PNG file.");
  }
  const bytes = await readReceipt(input.arg);
  const key = options["upload-key"] ?? randomUUID();
  const body = UploadExpenseReceiptSchema.safeParse({
    fileName,
    contentType,
    base64: bytes.toString("base64"),
    idempotencyKey: key,
  });
  if (!body.success) {
    return usage("Use a receipt filename of at most 255 characters.");
  }
  if (options["upload-key"] === undefined) {
    process.stderr.write(`Upload retry key: --upload-key ${key}\n`);
  }
  let result: unknown;
  try {
    result = await api(receiptPath, {
      method: "POST",
      body: body.data,
      idempotencyKey: key,
      signal: AbortSignal.timeout(uploadTimeoutMs),
      // One attempt per run. An automatic retry would share this timeout and could overlap an
      // upload that Corely is still storing. The user reruns with the key instead.
      retry: { maxAttempts: 1 },
    });
  } catch (error) {
    // No status means no answer arrived. A gateway status means the ingress gave up waiting.
    // The HTTP client does not wrap a failure to read an accepted response, such as a timeout
    // or a dropped connection while the body arrives. Corely may have stored that upload too.
    const unconfirmed =
      error instanceof HttpError
        ? [null, 502, 503, 504].includes(error.status)
        : error instanceof DOMException ||
          error instanceof TypeError ||
          error instanceof SyntaxError;
    if (unconfirmed) {
      throw new CliError(
        "UPSTREAM_UNAVAILABLE",
        `Corely did not confirm the upload in time. Rerun with --upload-key ${key} so the receipt is not added twice.`
      );
    }
    throw error;
  }
  return summary(ExpenseReceiptDraftSchema.parse(result));
}
