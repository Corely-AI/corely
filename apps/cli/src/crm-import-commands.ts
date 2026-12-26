import { createHash, randomUUID } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { basename } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { RequestOptions } from "@corely/api-client";
import {
  CrmImportConfirmSchema,
  CrmImportDestinationSchema,
  CrmImportJobSchema,
  CrmImportListSchema,
  CrmImportMappingSchema,
  CrmImportMetadataSchema,
  CrmImportRowsSchema,
  CrmImportUploadSchema,
  type CrmImportJob,
} from "@corely/contracts";
import { CliError } from "./errors";
import { crmUploadKeyHint, crmUploadKeyPattern } from "./upload-key";

type Options = {
  workspace?: string;
  destination?: string;
  delimiter?: string;
  mapping?: string;
  offset?: string;
  "preview-version"?: string;
  "upload-key"?: string;
  yes?: boolean;
};

const commandOptions = {
  upload: ["destination", "delimiter", "upload-key"],
  preview: ["mapping"],
  status: [],
  list: [],
  rows: ["offset"],
  apply: ["yes", "preview-version"],
} as const satisfies Record<string, readonly (keyof Options)[]>;

type Command = keyof typeof commandOptions;
type ImportApi = (path: string, options?: Omit<RequestOptions, "url">) => Promise<unknown>;
const importPath = "crm/imports";
const csvMaxBytes = 1024 * 1024;
const mappingMaxBytes = 16 * 1024;

function usage(message: string): never {
  throw new CliError("USAGE", message);
}

function summary(job: CrmImportJob) {
  return {
    id: job.id,
    destination: job.destination,
    fileName: job.fileName,
    headers: job.headers,
    status: job.status,
    version: job.version,
    mapping: job.mapping,
    counts: job.counts,
    error: job.error,
    expiresAt: job.expiresAt,
  };
}

async function readInput(path: string, maxBytes: number, label: string) {
  try {
    const info = await stat(path);
    if (info.isFile() && info.size > 0 && info.size <= maxBytes) {
      const contents = await readFile(path);
      if (contents.length > 0 && contents.length <= maxBytes) {
        return contents;
      }
    }
  } catch {
    // Use the same error for unreadable files and paths that are not regular files.
  }
  return usage(`Use a readable, nonempty ${label} file of at most ${maxBytes} bytes.`);
}

async function getMapping(job: CrmImportJob, mappingFile: string | undefined, api: ImportApi) {
  if (mappingFile) {
    const file = await readInput(mappingFile, mappingMaxBytes, "JSON mapping");
    try {
      return CrmImportMappingSchema.parse(JSON.parse(file.toString("utf8")));
    } catch {
      return usage("Invalid JSON mapping. See the Corely CLI guide for the mapping format.");
    }
  }

  const { fields } = CrmImportMetadataSchema.parse(
    await api(`${importPath}/metadata/${job.destination}`)
  );
  const columns = Object.fromEntries(
    fields.flatMap((field) => {
      const index = job.headers.findIndex((header) => header.toLowerCase() === field.toLowerCase());
      return index < 0 ? [] : [[field, index]];
    })
  );
  const matchField = job.destination === "DEALS" ? "recordId" : "email";
  if (!(matchField in columns)) {
    return usage(
      `CSV needs a ${matchField} column for default matching. Use --mapping for other mappings.`
    );
  }
  return CrmImportMappingSchema.parse({
    fields: columns,
    match: matchField === "email" ? "EMAIL" : "ID",
    duplicates: "SKIP",
  });
}

export function parseCrmImportCommand(positionals: string[], options: Options) {
  const [, resource, action, arg, ...extra] = positionals;
  if (resource !== "imports" || !Object.hasOwn(commandOptions, action) || extra.length) {
    return usage("Unknown CRM command. Run corely --help.");
  }
  const command = action as Command;
  if (command === "list" ? arg !== undefined : !arg) {
    return usage("Invalid arguments for this CRM command. Run corely --help.");
  }
  if (command !== "list" && command !== "upload" && !/^crm-import-[a-f0-9]{32}$/.test(arg)) {
    return usage("Use an import ID from corely crm imports list.");
  }
  for (const key of Object.keys(commandOptions).flatMap(
    (name) => commandOptions[name as Command]
  )) {
    if (
      options[key] !== undefined &&
      !(commandOptions[command] as readonly string[]).includes(key)
    ) {
      return usage(`--${key} is unavailable for crm imports ${command}.`);
    }
  }
  if (!options.workspace?.trim()) {
    return usage("Select the target explicitly with --workspace <id-or-slug>.");
  }
  if (command === "apply" && (!options.yes || !/^[1-5]$/.test(options["preview-version"] ?? ""))) {
    return usage("Review the preview, then pass --preview-version <1-5> and --yes to apply it.");
  }
  if (options.offset !== undefined && !/^(?:0|[1-9][0-9]{0,2}|1000)$/.test(options.offset)) {
    return usage("--offset must be an integer from 0 to 1000.");
  }
  return { command, arg };
}

export async function runCrmImportCommand(
  input: ReturnType<typeof parseCrmImportCommand>,
  options: Options,
  api: ImportApi
) {
  const { command, arg } = input;
  const jobPath = `${importPath}/${arg}`;
  switch (command) {
    case "upload": {
      const destination = CrmImportDestinationSchema.safeParse(
        (options.destination ?? "PEOPLE").toUpperCase()
      );
      if (!destination.success) {
        return usage("--destination must be PEOPLE, COMPANIES, LEADS or DEALS.");
      }
      const fileName = basename(arg);
      if (!fileName.toLowerCase().endsWith(".csv")) {
        return usage("Choose a CSV file.");
      }
      const bytes = await readInput(arg, csvMaxBytes, "CSV");
      const key = options["upload-key"] ?? randomUUID();
      if (!crmUploadKeyPattern.test(key)) {
        return usage(crmUploadKeyHint);
      }
      const body = CrmImportUploadSchema.safeParse({
        destination: destination.data,
        fileName,
        base64: bytes.toString("base64"),
        delimiter: options.delimiter,
        idempotencyKey: key,
      });
      if (!body.success) {
        return usage("Invalid upload options or filename. Check --delimiter and --upload-key.");
      }
      if (options["upload-key"] === undefined) {
        process.stderr.write(`Upload retry key: --upload-key ${key}\n`);
      }
      const result = await api(importPath, {
        method: "POST",
        body: body.data,
        idempotencyKey: key,
      });
      return summary(CrmImportJobSchema.parse(result));
    }
    case "list": {
      const { items } = CrmImportListSchema.parse(await api(importPath));
      return { items: items.map(summary) };
    }
    case "rows": {
      const result = await api(`${jobPath}/rows?offset=${options.offset ?? "0"}`);
      const { items, nextOffset } = CrmImportRowsSchema.parse(result);
      return {
        items: items.map(({ index, action, status, errors, warnings }) => ({
          index,
          action,
          status,
          errors,
          warnings,
        })),
        nextOffset,
      };
    }
    case "status":
      return summary(CrmImportJobSchema.parse(await api(jobPath)));
    case "preview": {
      const job = CrmImportJobSchema.parse(await api(jobPath));
      const mapping = await getMapping(job, options.mapping, api);
      if (
        isDeepStrictEqual(job.mapping, mapping) &&
        ["PREVIEW_QUEUED", "PREVIEWING", "READY"].includes(job.status)
      ) {
        return summary(job);
      }
      if (!["UPLOADED", "READY"].includes(job.status) || job.version >= 5) {
        throw new CliError(
          "IMPORT_NOT_CONFIGURABLE",
          `Import ${job.id} is ${job.status} at version ${job.version}.`
        );
      }
      const key = createHash("sha256")
        .update(JSON.stringify([job.id, job.version, mapping]))
        .digest("hex");
      const result = await api(`${jobPath}/preview`, {
        method: "POST",
        body: { mapping, idempotencyKey: key },
        idempotencyKey: key,
      });
      return summary(CrmImportJobSchema.parse(result));
    }
    case "apply": {
      const job = CrmImportJobSchema.parse(await api(jobPath));
      if (job.version !== Number(options["preview-version"])) {
        throw new CliError(
          "IMPORT_PREVIEW_CHANGED",
          "Review the current preview version before applying."
        );
      }
      if (["QUEUED", "RUNNING", "COMPLETED", "PARTIAL"].includes(job.status)) {
        return summary(job);
      }
      if (job.status !== "READY" || !job.previewToken) {
        throw new CliError(
          "IMPORT_NOT_READY",
          `Import ${job.id} is ${job.status}. Check its status before applying.`
        );
      }
      const key = createHash("sha256")
        .update(JSON.stringify([job.id, job.version, job.previewToken]))
        .digest("hex");
      const result = await api(`${jobPath}/confirm`, {
        method: "POST",
        body: CrmImportConfirmSchema.parse({
          confirmed: true,
          previewToken: job.previewToken,
          idempotencyKey: key,
        }),
        idempotencyKey: key,
      });
      return summary(CrmImportJobSchema.parse(result));
    }
  }
}
