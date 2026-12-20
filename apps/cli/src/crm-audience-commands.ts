import { randomUUID } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import type { RequestOptions } from "@corely/api-client";
import {
  AddCrmSuppressionSchema,
  CreateCrmMailBatchSchema,
  CreateCrmSegmentSchema,
  CrmContactFieldFilterSchema,
  CrmContactFilterSchema,
  CrmEmailPermissionBasisSchema,
  CrmEmailPermissionSchema,
  CrmIdentityPageSchema,
  CrmMailBatchPreviewSchema,
  CrmMailBatchSchema,
  CrmSegmentDetailSchema,
  CrmSegmentListSchema,
  CrmSegmentSchema,
  CrmSuppressionPageSchema,
  CrmSuppressionReasonSchema,
  CrmSuppressionSchema,
  PartyKindSchema,
  SetCrmEmailPermissionSchema,
  crmContactFilterToQuery,
  type CrmContactFilter,
  type CrmMailBatch,
} from "@corely/contracts";
import { idempotencyKeyPattern, outcomeUnknown, paramPattern } from "./crm-commands";
import { CliError, terminalLabel } from "./errors";

/**
 * Contacts, saved segments, the suppression list and batch email. These commands take named
 * flags instead of --data so that the CLI builds the same contact filter as Backoffice.
 */
export type CrmAudienceOptions = {
  workspace?: string;
  kind?: string;
  q?: string;
  tag?: string[];
  match?: string;
  field?: string[];
  permission?: string[];
  count?: boolean;
  cursor?: string;
  "page-size"?: string;
  basis?: string;
  source?: string;
  reason?: string;
  "granted-at"?: string;
  name?: string;
  description?: string;
  note?: string;
  mailbox?: string;
  segment?: string;
  subject?: string;
  text?: string;
  html?: string;
  rate?: string;
  contact?: string;
  yes?: boolean;
  "audience-fingerprint"?: string;
  "idempotency-key"?: string;
};

type Flag = keyof CrmAudienceOptions;
type CrmAudienceApi = (path: string, options?: Omit<RequestOptions, "url">) => Promise<unknown>;

const filterFlags = ["kind", "q", "tag", "match", "field", "permission"] as const;

const commands = {
  "contacts list": { args: [], flags: [...filterFlags, "count", "cursor", "page-size"] },
  "contacts permission show": { args: ["id"], flags: [] },
  "contacts permission set": {
    args: ["id"],
    flags: ["basis", "source", "reason", "granted-at", "idempotency-key"],
  },
  "segments list": { args: [], flags: [] },
  "segments create": {
    args: [],
    flags: ["name", "description", ...filterFlags, "idempotency-key"],
  },
  "segments show": { args: ["id"], flags: [] },
  "suppressions list": { args: [], flags: ["q", "reason", "cursor", "page-size"] },
  "suppressions add": { args: ["email"], flags: ["note", "idempotency-key"] },
  "batches create": {
    args: [],
    flags: ["mailbox", "segment", "subject", "text", "html", "rate", "idempotency-key"],
  },
  "batches preview": { args: ["id"], flags: ["contact"] },
  "batches send": { args: ["id"], flags: ["yes", "audience-fingerprint", "idempotency-key"] },
  "batches status": { args: ["id"], flags: [] },
} as const satisfies Record<string, { args: readonly string[]; flags: readonly Flag[] }>;

type CommandName = keyof typeof commands;

/** Resources handled here instead of the generic `corely crm <resource> <action>` table. */
export const crmAudienceResources = ["contacts", "segments", "suppressions", "batches"] as const;

/** Flags only these commands accept; other commands reject them. */
export const crmAudienceOnlyFlags = [
  ...new Set(
    Object.values(commands)
      .flatMap(({ flags }) => [...flags])
      .filter((flag) => !["name", "yes", "idempotency-key"].includes(flag))
  ),
] as Flag[];

/** Flags every CLI command may carry. */
const globalFlags = new Set(["workspace", "json", "help", "version"]);
const textMaxBytes = 256 * 1024;
const pageSizePattern = /^(?:[1-9]|[1-9][0-9]|100)$/;
const ratePattern = /^(?:[1-9]|[1-9][0-9]|1[01][0-9]|120)$/;

export const crmAudienceHelp = `CRM contacts, segments and batch email (each command requires --workspace <id-or-slug> and supports --json)
  corely crm contacts list [--kind INDIVIDUAL|ORGANIZATION] [--q <text>] [--tag <tag>]...
    [--match any|all] [--field <key=value>]... [--permission OPT_IN|EXISTING_CUSTOMER|NONE]...
    [--count] [--cursor <cursor>] [--page-size <1-100>]
      List contacts matching a filter; --count prints only the number of matches
  corely crm contacts permission show <id>
      Show a contact's email permission
  corely crm contacts permission set <id> --basis OPT_IN|EXISTING_CUSTOMER|NONE --source <text>
    --reason <text> [--granted-at <date>] [--idempotency-key <key>]
      Record a contact's email permission
  corely crm segments list
      List saved segments with their current size
  corely crm segments create --name <name> [--description <text>] [contacts list filter flags]
    [--idempotency-key <key>]
      Save a contact filter as a segment
  corely crm segments show <id>
      Show a segment and how many of its contacts may be emailed
  corely crm suppressions list [--q <text>] [--reason UNSUBSCRIBED|HARD_BOUNCE|COMPLAINT|MANUAL]
    [--cursor <cursor>] [--page-size <1-100>]
      List addresses that never receive batch email
  corely crm suppressions add <email> [--note <text>] [--idempotency-key <key>]
      Stop batch email to an address
  corely crm batches create --mailbox <id> --segment <id> --subject <text>
    [--text <text | @file>] [--html <html | @file>] [--rate <1-120>] [--idempotency-key <key>]
      Draft a batch email to a segment (nothing is sent)
  corely crm batches preview <id> [--contact <id>]
      Show the audience and one rendered message
  corely crm batches send <id> --yes --audience-fingerprint <fingerprint> [--idempotency-key <key>]
      Approve and start sending to the audience shown by preview
  corely crm batches status <id>
      Show a batch and its delivery counts`;

function usage(message: string): never {
  throw new CliError("USAGE", message);
}

export function isCrmAudienceCommand(positionals: string[]) {
  return (
    positionals[0] === "crm" &&
    (crmAudienceResources as readonly string[]).includes(positionals[1] ?? "")
  );
}

export type ParsedCrmAudienceCommand = {
  name: CommandName;
  arg?: string;
  filter?: CrmContactFilter;
};

function splitList(values: string[] | undefined) {
  return (values ?? [])
    .flatMap((value) => value.split(","))
    .map((value) => value.trim())
    .filter(Boolean);
}

function contactFilter(options: CrmAudienceOptions): CrmContactFilter {
  const kind = PartyKindSchema.safeParse((options.kind ?? "INDIVIDUAL").trim().toUpperCase());
  if (!kind.success) {
    return usage("--kind must be INDIVIDUAL or ORGANIZATION.");
  }
  const match = (options.match ?? "any").trim().toLowerCase();
  if (match !== "any" && match !== "all") {
    return usage("--match must be any or all.");
  }
  const permission = splitList(options.permission).map((value) => {
    const basis = CrmEmailPermissionBasisSchema.safeParse(value.toUpperCase());
    if (!basis.success) {
      return usage(
        `Unknown --permission "${terminalLabel(value).slice(0, 40)}". Use OPT_IN, EXISTING_CUSTOMER or NONE.`
      );
    }
    return basis.data;
  });
  const fields = (options.field ?? []).map((pair) => {
    const index = pair.indexOf("=");
    const field = CrmContactFieldFilterSchema.safeParse(
      index < 1 ? {} : { key: pair.slice(0, index), value: pair.slice(index + 1) }
    );
    if (!field.success) {
      return usage(
        "--field must look like key=value, with a field key such as plan and a value of 1-500 characters."
      );
    }
    return field.data;
  });
  const tags = (options.tag ?? []).map((tag) => tag.trim());
  if (tags.some((tag) => !tag)) {
    return usage("--tag must not be empty.");
  }
  const filter = CrmContactFilterSchema.safeParse({
    kind: kind.data,
    ...(options.q?.trim() ? { q: options.q.trim() } : {}),
    tags: [...new Set(tags)],
    tagMatch: match,
    fields,
    permission: [...new Set(permission)],
  });
  if (!filter.success) {
    return usage(
      "Use at most 20 --tag values of up to 64 characters, 10 --field values, and a --q of up to 200 characters."
    );
  }
  return filter.data;
}

export function parseCrmAudienceCommand(
  positionals: string[],
  options: CrmAudienceOptions & Record<string, unknown>
): ParsedCrmAudienceCommand {
  const [, resource, ...rest] = positionals;
  const depth = resource === "contacts" && rest[0] === "permission" ? 2 : 1;
  const name = [resource, ...rest.slice(0, depth)].join(" ");
  if (rest.length < depth || !Object.hasOwn(commands, name)) {
    return usage("Unknown CRM command. Run corely crm --help.");
  }
  const command = name as CommandName;
  const spec = commands[command];
  const args = rest.slice(depth);
  if (args.length !== spec.args.length) {
    return usage(
      `corely crm ${command} takes ${spec.args.length ? spec.args.map((arg) => `<${arg}>`).join(" ") : "no arguments"}.`
    );
  }
  const [arg] = args;
  if (arg !== undefined && spec.args[0] === "id" && !paramPattern.test(arg)) {
    return usage("<id> must be a record identifier.");
  }
  for (const [key, value] of Object.entries(options)) {
    if (
      value !== undefined &&
      !globalFlags.has(key) &&
      !(spec.flags as readonly string[]).includes(key)
    ) {
      return usage(`--${key} is unavailable for crm ${command}.`);
    }
  }
  if (!options.workspace?.trim()) {
    return usage("Select the target explicitly with --workspace <id-or-slug>.");
  }
  const key = options["idempotency-key"];
  if (key !== undefined && !idempotencyKeyPattern.test(key)) {
    return usage("--idempotency-key must be 1-128 letters, digits, or _.:- characters.");
  }
  if (options["page-size"] !== undefined && !pageSizePattern.test(options["page-size"])) {
    return usage("--page-size must be an integer from 1 to 100.");
  }
  if (options.cursor !== undefined && !options.cursor.trim()) {
    return usage("--cursor must not be empty.");
  }

  switch (command) {
    case "contacts list":
      return { name: command, filter: contactFilter(options) };
    case "segments create":
      if (!options.name?.trim()) {
        return usage("crm segments create needs --name <name>.");
      }
      return { name: command, filter: contactFilter(options) };
    case "contacts permission set":
      if (!CrmEmailPermissionBasisSchema.safeParse(options.basis?.trim().toUpperCase()).success) {
        return usage(
          options.basis === undefined
            ? "crm contacts permission set needs --basis OPT_IN, EXISTING_CUSTOMER or NONE."
            : "--basis must be OPT_IN, EXISTING_CUSTOMER or NONE."
        );
      }
      if (!options.source?.trim()) {
        return usage("crm contacts permission set needs --source, such as a form or event.");
      }
      if (!options.reason?.trim()) {
        return usage("crm contacts permission set needs --reason explaining the change.");
      }
      return { name: command, arg };
    case "suppressions list":
      if (
        options.reason !== undefined &&
        !CrmSuppressionReasonSchema.safeParse(options.reason.trim().toUpperCase()).success
      ) {
        return usage("--reason must be UNSUBSCRIBED, HARD_BOUNCE, COMPLAINT or MANUAL.");
      }
      return { name: command };
    case "batches create":
      for (const flag of ["mailbox", "segment", "subject"] as const) {
        if (!options[flag]?.trim()) {
          return usage(`crm batches create needs --${flag}.`);
        }
      }
      for (const flag of ["mailbox", "segment"] as const) {
        if (!paramPattern.test(options[flag] ?? "")) {
          return usage(`--${flag} must be a record identifier.`);
        }
      }
      if (options.text === undefined && options.html === undefined) {
        return usage("crm batches create needs --text or --html with the message body.");
      }
      if (options.rate !== undefined && !ratePattern.test(options.rate)) {
        return usage("--rate must be an integer from 1 to 120 messages per minute.");
      }
      return { name: command };
    case "batches preview":
      if (options.contact !== undefined && !paramPattern.test(options.contact)) {
        return usage("--contact must be a record identifier.");
      }
      return { name: command, arg };
    case "batches send":
      if (!options.yes) {
        return usage(
          "crm batches send emails every contact in the audience. Run batches preview, then pass --yes."
        );
      }
      if (
        !CrmMailBatchPreviewSchema.shape.audienceFingerprint.safeParse(
          options["audience-fingerprint"]
        ).success
      ) {
        return usage(
          "Run batches preview, then pass its audienceFingerprint as --audience-fingerprint."
        );
      }
      return { name: command, arg };
    default:
      return { name: command, ...(arg === undefined ? {} : { arg }) };
  }
}

/** Parses a response with its contract so the output matches the documented shape. */
function expect<T>(
  schema: { safeParse(value: unknown): { success: true; data: T } | { success: false } },
  value: unknown
): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new CliError(
      "UNEXPECTED_RESPONSE",
      "Corely returned a response this CLI version does not understand. Update corely-cli."
    );
  }
  return parsed.data;
}

type BodyCheck<T> =
  | { success: true; data: T }
  | { success: false; error: { issues: { path: (string | number)[]; message: string }[] } };

/** Turns a request body validation failure into a usage error naming the flag. */
function checkBody<T>(result: BodyCheck<T>, flags: Record<string, string>): T {
  if (result.success) {
    return result.data;
  }
  const [issue] = result.error.issues;
  const flag = flags[String(issue?.path[0] ?? "")];
  return usage(`${flag ? `${flag}: ` : ""}${issue?.message ?? "Invalid request."}`);
}

async function readTextFlag(value: string, flag: string) {
  if (!value.startsWith("@")) {
    return value;
  }
  try {
    const info = await stat(value.slice(1));
    if (info.isFile() && info.size > 0 && info.size <= textMaxBytes) {
      return (await readFile(value.slice(1))).toString("utf8");
    }
  } catch {
    // Report unreadable files and non-files the same way.
  }
  return usage(`${flag} @file must be a readable, nonempty file of at most ${textMaxBytes} bytes.`);
}

function idempotencyKey(options: CrmAudienceOptions) {
  const flag = options["idempotency-key"];
  return { key: flag ?? randomUUID(), generated: flag === undefined };
}

/**
 * Sends a deduplicated change. The key is printed before sending so a lost response can be
 * retried safely; failures with an unknown outcome name the key to reuse.
 */
async function write(
  api: CrmAudienceApi,
  label: string,
  path: string,
  method: "POST" | "PUT",
  body: Record<string, unknown>,
  { key, generated }: { key: string; generated: boolean }
) {
  if (generated) {
    process.stderr.write(`Retry key: --idempotency-key ${key}\n`);
  }
  try {
    return await api(path, { method, body, idempotencyKey: key });
  } catch (error) {
    if (!outcomeUnknown(error)) {
      throw error;
    }
    throw new CliError(
      "OUTCOME_UNKNOWN",
      `Corely did not confirm crm ${label}. Retry with the same request and --idempotency-key ${key}.`
    );
  }
}

function sendSummary(batch: CrmMailBatch) {
  const { counts } = batch;
  const skipped = {
    suppressed: counts.skippedSuppressed,
    notPermitted: counts.skippedNotPermitted,
    noEmail: counts.skippedNoEmail,
  };
  const queued =
    counts.recipients -
    skipped.suppressed -
    skipped.notPermitted -
    skipped.noEmail -
    counts.canceled;
  return { queued, skipped };
}

export type CrmAudienceResult = { data: Record<string, unknown>; display?: string };

export async function runCrmAudienceCommand(
  command: ParsedCrmAudienceCommand,
  options: CrmAudienceOptions,
  api: CrmAudienceApi
): Promise<CrmAudienceResult> {
  const id = encodeURIComponent(command.arg ?? "");
  switch (command.name) {
    case "contacts list": {
      // One query builder for the CLI and Backoffice, so both select the same contacts.
      const query = crmContactFilterToQuery(
        command.filter as CrmContactFilter,
        new URLSearchParams()
      );
      if (options.count) {
        query.set("count", "true");
      }
      if (options.cursor) {
        query.set("cursor", options.cursor);
      }
      const pageSize = options["page-size"] ?? (options.count ? "1" : undefined);
      if (pageSize) {
        query.set("pageSize", pageSize);
      }
      const page = expect(CrmIdentityPageSchema, await api(`crm/identities?${query.toString()}`));
      if (options.count) {
        if (page.total === undefined) {
          throw new CliError("UNEXPECTED_RESPONSE", "Corely did not return a contact count.");
        }
        return { data: { total: page.total }, display: String(page.total) };
      }
      return { data: { items: page.items, nextCursor: page.nextCursor, total: page.total } };
    }
    case "contacts permission show":
      return {
        data: {
          permission: expect(
            CrmEmailPermissionSchema,
            await api(`crm/identities/${id}/email-permission`)
          ),
        },
      };
    case "contacts permission set": {
      const key = idempotencyKey(options);
      const body = checkBody(
        SetCrmEmailPermissionSchema.safeParse({
          basis: options.basis?.trim().toUpperCase(),
          source: options.source,
          ...(options["granted-at"] === undefined ? {} : { grantedAt: options["granted-at"] }),
          reason: options.reason,
          idempotencyKey: key.key,
        }),
        { basis: "--basis", source: "--source", grantedAt: "--granted-at", reason: "--reason" }
      );
      const result = await write(
        api,
        "contacts permission set",
        `crm/identities/${id}/email-permission`,
        "PUT",
        body,
        key
      );
      return { data: { permission: expect(CrmEmailPermissionSchema, result) } };
    }
    case "segments list":
      return { data: { items: expect(CrmSegmentListSchema, await api("crm/segments")).items } };
    case "segments create": {
      const key = idempotencyKey(options);
      const body = checkBody(
        CreateCrmSegmentSchema.safeParse({
          name: options.name,
          ...(options.description?.trim() ? { description: options.description } : {}),
          filter: command.filter,
          idempotencyKey: key.key,
        }),
        { name: "--name", description: "--description", filter: "Filter" }
      );
      const result = await write(api, "segments create", "crm/segments", "POST", body, key);
      return { data: { segment: expect(CrmSegmentSchema, result) } };
    }
    case "segments show":
      return {
        data: { segment: expect(CrmSegmentDetailSchema, await api(`crm/segments/${id}`)) },
      };
    case "suppressions list": {
      const query = new URLSearchParams();
      if (options.q?.trim()) {
        query.set("q", options.q.trim());
      }
      if (options.reason) {
        query.set("reason", options.reason.trim().toUpperCase());
      }
      if (options.cursor) {
        query.set("cursor", options.cursor);
      }
      if (options["page-size"]) {
        query.set("pageSize", options["page-size"]);
      }
      const text = query.toString();
      const page = expect(
        CrmSuppressionPageSchema,
        await api(`crm/suppressions${text ? `?${text}` : ""}`)
      );
      return { data: { items: page.items, nextCursor: page.nextCursor } };
    }
    case "suppressions add": {
      const key = idempotencyKey(options);
      const body = checkBody(
        AddCrmSuppressionSchema.safeParse({
          email: command.arg,
          ...(options.note?.trim() ? { note: options.note } : {}),
          idempotencyKey: key.key,
        }),
        { email: "<email>", note: "--note" }
      );
      const result = await write(api, "suppressions add", "crm/suppressions", "POST", body, key);
      return { data: { suppression: expect(CrmSuppressionSchema, result) } };
    }
    case "batches create": {
      const text =
        options.text === undefined ? undefined : await readTextFlag(options.text, "--text");
      const html =
        options.html === undefined ? undefined : await readTextFlag(options.html, "--html");
      const key = idempotencyKey(options);
      const body = checkBody(
        CreateCrmMailBatchSchema.safeParse({
          mailboxId: options.mailbox,
          segmentId: options.segment,
          subject: options.subject,
          ...(text === undefined ? {} : { text }),
          ...(html === undefined ? {} : { html }),
          ...(options.rate === undefined ? {} : { ratePerMinute: Number(options.rate) }),
          idempotencyKey: key.key,
        }),
        {
          mailboxId: "--mailbox",
          segmentId: "--segment",
          subject: "--subject",
          text: "--text",
          html: "--html",
          ratePerMinute: "--rate",
        }
      );
      const result = await write(api, "batches create", "crm/mail-batches", "POST", body, key);
      return { data: { batch: expect(CrmMailBatchSchema, result) } };
    }
    case "batches preview": {
      // Preview reads only, but Corely does not deduplicate POSTs without a key: never retry.
      const result = await api(`crm/mail-batches/${id}/preview`, {
        method: "POST",
        body: options.contact ? { partyId: options.contact } : {},
        retry: { maxAttempts: 1 },
      });
      return { data: { preview: expect(CrmMailBatchPreviewSchema, result) } };
    }
    case "batches send": {
      // Inspect current status without replacing the fingerprint the operator reviewed.
      const preview = expect(
        CrmMailBatchPreviewSchema,
        await api(`crm/mail-batches/${id}/preview`, {
          method: "POST",
          body: {},
          retry: { maxAttempts: 1 },
        })
      );
      if (preview.batch.status !== "DRAFT" && options["idempotency-key"] === undefined) {
        throw new CliError(
          "BATCH_NOT_DRAFT",
          `Batch ${command.arg} is ${preview.batch.status}, so nothing was sent. Run corely crm batches status ${command.arg}.`
        );
      }
      const audienceFingerprint = options["audience-fingerprint"];
      const key = idempotencyKey(options);
      const result = await write(
        api,
        "batches send",
        `crm/mail-batches/${id}/send`,
        "POST",
        { approved: true, audienceFingerprint, idempotencyKey: key.key },
        key
      );
      const batch = expect(CrmMailBatchSchema, result);
      const { queued, skipped } = sendSummary(batch);
      return {
        data: { batch, audience: preview.audience, queued, skipped },
        display: [
          `Batch ${batch.id} is ${batch.status}.`,
          `Queued to send: ${queued}`,
          `Skipped: ${skipped.suppressed} suppressed, ${skipped.notPermitted} not permitted, ${skipped.noEmail} without email`,
          `Run corely crm batches status ${batch.id} to follow delivery.`,
        ].join("\n"),
      };
    }
    case "batches status":
      return {
        data: { batch: expect(CrmMailBatchSchema, await api(`crm/mail-batches/${id}`)) },
      };
  }
}
