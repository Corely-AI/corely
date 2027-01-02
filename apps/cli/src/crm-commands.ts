import { randomUUID } from "node:crypto";
import { readCommandData } from "./command-data";
import { writeFile } from "node:fs/promises";
import { HttpError, type RequestOptions } from "@corely/api-client";
import { CliError } from "./errors";

type Method = "GET" | "POST" | "PATCH" | "PUT" | "DELETE";

/**
 * One CLI action mapped onto an existing HTTP route of its group (CRM or Classes). The API owns
 * validation and authorization; the CLI only shapes the request.
 */
export type CrmRoute = {
  method: Method;
  /** Path below the group prefix, such as `crm/`. `:workspaceId` is the selected workspace. */
  path: string;
  /** API prefix for a route that is not below its group's prefix, such as `customers`. */
  base?: string;
  /** Whether the action accepts a JSON body through --data. */
  body?: "required" | "optional";
  /**
   * How the API deduplicates this action. "body": the body schema requires an idempotencyKey
   * (the CLI adds one when absent). "uuid-body" also requires UUID format.
   * "header": the API prefers X-Idempotency-Key over the body key.
   * Absent: the API does not deduplicate, so the CLI never retries it and takes no key.
   */
  idempotency?: "body" | "uuid-body" | "header";
  /**
   * Send the request once even with a key, because the API stores the retry result only after
   * the write has finished. The key is then for a repeat the user runs themself.
   */
  manualRetry?: true;
  /** Synchronous AI work: longer timeout and no automatic retry. */
  slow?: true;
  /** Irreversible or outbound action: requires --yes. */
  confirm?: true | ((body: Record<string, unknown>) => boolean);
  /** Body field the API requires to be `true` as the user's approval; --yes sets it. */
  approval?: string;
  /** Binary response: requires --output. */
  download?: true;
  /** Accepts --query key=value pairs. */
  query?: true;
  summary: string;
};

export const readRoute = (
  path: string,
  summary: string,
  query?: true,
  extra: Partial<CrmRoute> = {}
): CrmRoute => ({
  method: "GET",
  path,
  summary,
  ...(query ? { query } : {}),
  ...extra,
});
export const writeRoute = (
  method: Exclude<Method, "GET">,
  path: string,
  summary: string,
  extra: Partial<CrmRoute> = {}
): CrmRoute => ({ method, path, summary, body: "required", ...extra });
const get = readRoute;
const send = writeRoute;

const ai: Partial<CrmRoute> = { slow: true };

/** Every user-facing CRM route. Webhooks and service-token routes are excluded. */
export const crmRoutes: Record<string, Record<string, CrmRoute>> = {
  accounts: {
    list: get("accounts", "List accounts", true),
    get: get("accounts/:id", "Show an account"),
    create: send("POST", "accounts", "Create an account"),
    update: send("PATCH", "accounts/:id", "Update an account"),
    attributes: get("accounts/:id/custom-attributes", "Show account custom attributes"),
    "set-attributes": send(
      "PUT",
      "accounts/:id/custom-attributes",
      "Replace account custom attributes"
    ),
  },
  activities: {
    list: get("activities", "List activities", true),
    create: send(
      "POST",
      "activities",
      'Create an activity (lead note: type "NOTE", leadId, subject, body)',
      {
        idempotency: "header",
      }
    ),
    update: send("PATCH", "activities/:id", "Update an activity"),
    complete: send("POST", "activities/:id/complete", "Complete an activity", {
      body: "optional",
    }),
  },
  timeline: {
    get: get("timeline/:entityType/:entityId", "Show a record timeline", true),
  },
  "channel-templates": {
    list: get("workspaces/:workspaceId/channel-templates", "List channel templates", true),
    create: send("POST", "workspaces/:workspaceId/channel-templates", "Create a channel template"),
    generate: send(
      "POST",
      "workspaces/:workspaceId/channel-templates/ai/generate",
      "Draft a channel template with AI",
      ai
    ),
    update: send(
      "PATCH",
      "workspaces/:workspaceId/channel-templates/:id",
      "Update a channel template"
    ),
    delete: send(
      "DELETE",
      "workspaces/:workspaceId/channel-templates/:id",
      "Delete a channel template",
      { body: undefined, confirm: true }
    ),
  },
  channels: {
    list: get("channels", "List communication channels"),
  },
  communications: {
    draft: send("POST", "communications/draft", "Create a message draft"),
    send: send(
      "POST",
      "communications/:id/send",
      "Mark a drafted message as queued (delivers nothing; use crm mailboxes send-draft)",
      { body: "optional", confirm: true }
    ),
    log: send("POST", "communications/log", "Log a message sent elsewhere"),
  },
  mailboxes: {
    list: get("mailboxes", "List all CRM mailboxes (mailbox managers)"),
    accessible: get("mailboxes/accessible", "List mailboxes you can read or send from"),
    create: send("POST", "mailboxes", "Create a mailbox on a mail connection"),
    policy: get("mailboxes/:id/policy", "Show a mailbox's access policy"),
    "set-policy": send("PUT", "mailboxes/:id/policy", "Replace a mailbox's access policy", {
      idempotency: "body",
      confirm: true,
      approval: "confirmed",
    }),
    messages: get("mailboxes/:id/messages", "List a mailbox's latest messages"),
    sync: send("POST", "mailboxes/:id/sync", "Fetch new messages from the provider", {
      body: "optional",
    }),
    share: send(
      "POST",
      "mailboxes/:id/messages/:messageId/share",
      "Share a mailbox message to a customer, lead, or deal timeline",
      { idempotency: "body", confirm: true, approval: "confirmed" }
    ),
    review: send("POST", "mailboxes/:id/review", "Check an email before sending it", {
      idempotency: "body",
    }),
    send: send("POST", "mailboxes/:id/send", "Send an email from a mailbox", {
      idempotency: "body",
      confirm: true,
      approval: "approved",
    }),
    "review-draft": send(
      "POST",
      "mailboxes/:id/drafts/:draftId/review",
      "Review an existing email draft with its sending mailbox",
      { body: undefined }
    ),
    "send-draft": send(
      "POST",
      "mailboxes/:id/drafts/:draftId/send",
      "Send an existing email draft using the key and version returned by review-draft",
      { confirm: true, approval: "approved" }
    ),
    "delivery-status": send(
      "POST",
      "mailboxes/:id/delivery-status",
      'Show a send\'s delivery status (--data \'{"idempotencyKey":"..."}\')'
    ),
  },
  ai: {
    "deal-insights": get("deals/:id/ai/insights", "Show AI insights for a deal", true, ai),
    "deal-recommendations": get(
      "deals/:id/ai/recommendations",
      "Show AI recommendations for a deal",
      true,
      ai
    ),
    "draft-message": send("POST", "deals/:id/ai/draft-message", "Draft a deal message with AI", ai),
    "parse-activity": send("POST", "activities/ai/parse", "Parse text into an activity", ai),
    "extract-activity": send("POST", "activities/ai/extract", "Extract activities from text", ai),
    summarize: send("POST", "comms/ai/summarize", "Summarize a conversation", ai),
    settings: get("ai/settings", "Show CRM AI settings"),
    "update-settings": send("PATCH", "ai/settings", "Update CRM AI settings"),
  },
  calendar: {
    list: get("calendar", "List meetings (--query from=... --query to=...)", true),
    create: send("POST", "calendar", "Schedule a meeting", { idempotency: "body" }),
    update: send("PUT", "calendar/:id", "Update a meeting", { idempotency: "body" }),
    transition: send(
      "POST",
      "calendar/:id/transition",
      "Complete a meeting or cancel it with --yes",
      {
        idempotency: "body",
        confirm: (body) => body.status === "CANCELED",
      }
    ),
  },
  "custom-fields": {
    get: get("custom-fields/:type/:id", "Show custom field values for a record"),
    set: send("PUT", "custom-fields/:type/:id", "Set custom field values for a record", {
      idempotency: "body",
    }),
  },
  exports: {
    list: get("exports", "List exports"),
    metadata: get("exports/metadata/:object", "Show exportable fields for a record kind"),
    create: send("POST", "exports", "Start an export", { idempotency: "body" }),
    status: get("exports/:id", "Show an export"),
    resume: send("POST", "exports/:id/resume", "Resume an export", {
      body: "optional",
      idempotency: "body",
    }),
    cancel: send("POST", "exports/:id/cancel", "Cancel an export", {
      body: "optional",
      idempotency: "body",
      confirm: true,
    }),
    download: get("exports/:id/download", "Download a finished export as CSV"),
  },
  identities: {
    list: get(
      "identities",
      "List people or companies (--query kind=INDIVIDUAL|ORGANIZATION)",
      true
    ),
    get: get("identities/:id", "Show a person or company"),
    create: send("POST", "identities", "Create a person or company", { idempotency: "header" }),
    update: send("PATCH", "identities/:id", "Update a person or company"),
    archive: send("POST", "identities/:id/archive", "Archive a person or company", {
      body: undefined,
      confirm: true,
    }),
    restore: send("POST", "identities/:id/restore", "Restore an archived record", {
      body: undefined,
    }),
    duplicates: get("identities/:id/duplicates", "Find likely duplicates"),
    "merge-preview": get("identities/:id/merge-preview/:targetId", "Preview a merge"),
    merge: send("POST", "identities/:id/merge", "Merge two records", {
      idempotency: "body",
      confirm: true,
    }),
    company: get("identities/:id/company", "Show a person's company"),
    "set-company": send("PUT", "identities/:id/company", "Set a person's company", {
      idempotency: "body",
    }),
  },
  imports: {
    metadata: get("imports/metadata/:destination", "Show importable fields for a destination"),
    resume: send("POST", "imports/:id/resume", "Resume an import", {
      body: "optional",
      idempotency: "body",
    }),
    cancel: send("POST", "imports/:id/cancel", "Cancel an import", {
      body: "optional",
      idempotency: "body",
      confirm: true,
    }),
    errors: get("imports/:id/errors", "Download an import error report as CSV"),
  },
  notes: {
    get: get("notes/:id", "Show a note"),
    pinned: get("notes/pinned/:entityType/:entityId", "List pinned notes for a record", true),
    pin: send("POST", "notes/:id/pin", "Pin or unpin a note", { idempotency: "body" }),
    attach: send("POST", "notes/:id/attachments", "Attach a file to a note", {
      idempotency: "body",
    }),
    detach: send("DELETE", "notes/:id/attachments/:documentId", "Remove a note attachment", {
      body: "optional",
      idempotency: "body",
      confirm: true,
    }),
    download: get("notes/:id/attachments/:documentId", "Download a note attachment"),
  },
  reports: {
    operational: get("reports/operational", "Show the operational report", true),
    "follow-up-rule": get("reports/follow-up-rule", "Show the follow-up rule"),
    "set-follow-up-rule": send("POST", "reports/follow-up-rule", "Set the follow-up rule", {
      idempotency: "body",
    }),
    "review-follow-ups": send("POST", "reports/follow-ups/review", "Propose follow-ups"),
    "apply-follow-ups": send("POST", "reports/follow-ups/apply", "Create proposed follow-ups", {
      confirm: true,
    }),
  },
  search: {
    query: get("search", "Search CRM records (--query q=...)", true),
    resolve: send("POST", "search/resolve", "Resolve a navigation target"),
  },
  favorites: {
    list: get("favorites", "List favorites"),
    add: send("POST", "favorites/add", "Add a favorite", { idempotency: "body" }),
    remove: send("POST", "favorites/remove", "Remove a favorite", { idempotency: "body" }),
    reorder: send("POST", "favorites/reorder", "Reorder favorites", { idempotency: "body" }),
  },
  pipelines: {
    list: get("pipelines", "List deal pipelines"),
    get: get("pipelines/:id", "Show a deal pipeline"),
    create: send("POST", "pipelines", "Create a deal pipeline", { idempotency: "body" }),
    update: send("PATCH", "pipelines/:id", "Update a deal pipeline"),
  },
  "deal-views": {
    list: get("deal-views", "List saved deal views"),
    save: send("POST", "deal-views", "Create or update a saved deal view", { idempotency: "body" }),
    delete: send("DELETE", "deal-views/:id", "Delete a saved deal view", {
      idempotency: "body",
      confirm: true,
    }),
  },
  deals: {
    list: get("deals", "List deals", true),
    get: get("deals/:id", "Show a deal"),
    create: send("POST", "deals", "Create a deal", { idempotency: "header" }),
    update: send("PATCH", "deals/:id", "Update a deal"),
    "move-stage": send("POST", "deals/:id/move-stage", "Move a deal to another stage", {
      idempotency: "header",
    }),
    "mark-won": send("POST", "deals/:id/mark-won", "Mark a deal won", {
      body: "optional",
      confirm: true,
    }),
    "mark-lost": send("POST", "deals/:id/mark-lost", "Mark a deal lost", {
      body: "optional",
      confirm: true,
    }),
    reorder: send("POST", "deals/:id/reorder", "Reorder a deal on the board", {
      idempotency: "body",
    }),
    "edit-cell": send("POST", "deals/:id/edit-cell", "Edit one deal field from the table", {
      idempotency: "body",
    }),
    pipeline: get("deals/pipeline", "Show the deal board"),
    "board-totals": get("deals/board-totals", "Show board totals (--query pipelineId=...)", true),
    message: send("POST", "deals/:id/messages", "Log a message on a deal", { confirm: true }),
  },
  leads: {
    list: get("leads", "List leads (--query status=...)", true),
    get: get("leads/:id", "Show a lead, including its linkVersion and status"),
    create: send("POST", "leads", "Create a lead"),
    update: send("PATCH", "leads/:id", "Update editable fields (fields object and linkVersion)", {
      idempotency: "uuid-body",
    }),
    "update-links": send(
      "POST",
      "leads/:id/links",
      "Link a person or company (personId or companyId, current title and linkVersion)",
      { idempotency: "uuid-body" }
    ),
    "update-status": send(
      "POST",
      "leads/:id/status",
      "Change lead status (expectedStatus and status)"
    ),
    convert: send("POST", "leads/:id/convert", "Convert a lead and create a deal", {
      body: "optional",
      confirm: true,
    }),
    "convert-with-deal": send(
      "POST",
      "leads/:id/convert-with-deal",
      "Convert a lead and create a deal",
      { body: "optional", confirm: true }
    ),
    "convert-without-deal": send(
      "POST",
      "leads/:id/convert-without-deal",
      "Convert a lead without a deal",
      { body: "optional", confirm: true }
    ),
  },
  sequences: {
    list: get("sequences", "List sequences"),
    get: get("sequences/:id", "Show a sequence"),
    create: send("POST", "sequences", "Create a sequence"),
    update: send("PATCH", "sequences/:id", "Update a sequence"),
    enroll: send("POST", "sequences/enroll", "Enroll a record in a sequence", { confirm: true }),
  },
};

// Downloads are GET routes with binary responses.
for (const [resource, action] of [
  ["exports", "download"],
  ["imports", "errors"],
  ["notes", "download"],
] as const) {
  crmRoutes[resource][action].download = true;
}

export type CrmOptions = {
  workspace?: string;
  data?: string;
  query?: string[];
  output?: string;
  yes?: boolean;
  "idempotency-key"?: string;
};

export type CrmApi = (path: string, options?: Omit<RequestOptions, "url">) => Promise<unknown>;

/** A command group whose actions map onto routes below one API prefix. */
export type RouteGroup = {
  /** The command group and the API path prefix, such as `crm`. */
  name: string;
  /** How messages name the group, such as `CRM`. */
  label: string;
  routes: Record<string, Record<string, CrmRoute>>;
};
const crmGroup: RouteGroup = { name: "crm", label: "CRM", routes: crmRoutes };

export const paramPattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const queryKeyPattern = /^[A-Za-z][A-Za-z0-9_.[\]]{0,63}$/;
export const idempotencyKeyPattern = /^[A-Za-z0-9_.:-]{1,128}$/;
const uuidPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

function usage(message: string): never {
  throw new CliError("USAGE", message);
}

function routeParams(route: CrmRoute) {
  return [...route.path.matchAll(/:([A-Za-z]+)/g)]
    .map((match) => match[1])
    .filter((name) => name !== "workspaceId");
}

export function crmHelp(leadOnly = false) {
  return routeHelp(
    crmGroup,
    leadOnly
      ? {
          leads: crmRoutes.leads,
          activities: { create: crmRoutes.activities.create },
          timeline: crmRoutes.timeline,
        }
      : crmRoutes
  );
}

export function routeHelp(group: RouteGroup, resources = group.routes) {
  const lines = Object.entries(resources).flatMap(([resource, actions]) =>
    Object.entries(actions).map(([action, route]) => {
      const args = routeParams(route)
        .map((name) => `<${name}>`)
        .join(" ");
      const flags = [
        route.body === "required" ? "--data <json>" : route.body ? "[--data <json>]" : "",
        route.query ? "[--query k=v]" : "",
        route.download ? "--output <file>" : "",
        route.idempotency === "uuid-body"
          ? "[--idempotency-key <uuid>]"
          : route.idempotency
            ? "[--idempotency-key <key>]"
            : "",
        route.confirm === true ? "--yes" : route.confirm ? "[--yes]" : "",
      ]
        .filter(Boolean)
        .join(" ");
      return `  corely ${group.name} ${resource} ${action}${args ? ` ${args}` : ""}${flags ? ` ${flags}` : ""}\n      ${route.summary}`;
    })
  );
  return lines.join("\n");
}

export type ParsedCrmCommand = {
  resource: string;
  action: string;
  route: CrmRoute;
  params: Record<string, string>;
};

export function parseCrmCommand(positionals: string[], options: CrmOptions): ParsedCrmCommand {
  return parseRouteCommand(crmGroup, positionals, options);
}

export function parseRouteCommand(
  group: RouteGroup,
  positionals: string[],
  options: CrmOptions
): ParsedCrmCommand {
  const [, resource, action, ...args] = positionals;
  const route =
    resource && Object.hasOwn(group.routes, resource) && action
      ? Object.hasOwn(group.routes[resource], action)
        ? group.routes[resource][action]
        : undefined
      : undefined;
  if (!route) {
    return usage(`Unknown ${group.label} command. Run corely ${group.name} --help.`);
  }
  const names = routeParams(route);
  const commandName = `${group.name} ${resource} ${action}`;
  if (args.length !== names.length) {
    return usage(
      `corely ${commandName} takes ${names.length ? names.map((name) => `<${name}>`).join(" ") : "no arguments"}.`
    );
  }
  const params: Record<string, string> = {};
  names.forEach((name, index) => {
    if (!paramPattern.test(args[index])) {
      usage(`<${name}> must be a record identifier.`);
    }
    params[name] = args[index];
  });
  if (!options.workspace?.trim()) {
    return usage("Select the target explicitly with --workspace <id-or-slug>.");
  }
  if (options.data !== undefined && !route.body) {
    return usage(`--data is unavailable for ${commandName}.`);
  }
  if (options.data === undefined && route.body === "required") {
    return usage(`${commandName} needs --data <json | @file | ->.`);
  }
  if (options.query?.length && !route.query) {
    return usage(`--query is unavailable for ${commandName}.`);
  }
  if (options.output !== undefined && !route.download) {
    return usage(`--output is unavailable for ${commandName}.`);
  }
  if (route.download && !options.output?.trim()) {
    return usage(`${commandName} needs --output <file>.`);
  }
  if (options["idempotency-key"] !== undefined) {
    if (!route.idempotency) {
      return usage(
        `--idempotency-key is unavailable for ${commandName}: Corely does not deduplicate it.`
      );
    }
    if (!idempotencyKeyPattern.test(options["idempotency-key"])) {
      return usage("--idempotency-key must be 1-128 letters, digits, or _.:- characters.");
    }
    if (route.idempotency === "uuid-body" && !uuidPattern.test(options["idempotency-key"])) {
      return usage("--idempotency-key must be a UUID for this command.");
    }
  }
  if (route.confirm === true && !options.yes) {
    return confirmationRequired(commandName);
  }
  if (options.yes && !route.confirm) {
    return usage(`--yes is unavailable for ${commandName}.`);
  }
  return { resource, action, route, params };
}

function buildQuery(pairs: string[] | undefined) {
  const query = new URLSearchParams();
  for (const pair of pairs ?? []) {
    const index = pair.indexOf("=");
    const key = index < 0 ? "" : pair.slice(0, index);
    if (!queryKeyPattern.test(key)) {
      usage("--query must look like key=value.");
    }
    query.append(key, pair.slice(index + 1));
  }
  const text = query.toString();
  return text ? `?${text}` : "";
}

/** Timeout for synchronous AI routes; other routes keep the client default. */
export const slowRouteTimeoutMs = 60_000;

/** A failure after which the server may or may not have applied the request. */
export function outcomeUnknown(error: unknown) {
  // The client can surface a response-body read or parse failure directly after a 2xx.
  return (
    !(error instanceof HttpError) ||
    error.status === null ||
    error.status === 408 ||
    error.status >= 500
  );
}

function confirmationRequired(name: string): never {
  return usage(`${name} requires confirmation. Pass --yes.`);
}

export function runCrmCommand(
  command: ParsedCrmCommand,
  options: CrmOptions,
  workspaceId: string,
  api: CrmApi
) {
  return runRouteCommand(crmGroup, command, options, workspaceId, api);
}

export async function runRouteCommand(
  group: RouteGroup,
  command: ParsedCrmCommand,
  options: CrmOptions,
  workspaceId: string,
  api: CrmApi
) {
  const { route, params, resource, action } = command;
  const commandName = `${group.name} ${resource} ${action}`;
  const path = `${route.base ?? group.name}/${route.path.replace(
    /:([A-Za-z]+)/g,
    (_, name: string) => encodeURIComponent(name === "workspaceId" ? workspaceId : params[name])
  )}${buildQuery(options.query)}`;
  // AI routes do slow, costly work: wait longer and never repeat it automatically.
  const timing: Omit<RequestOptions, "url"> = route.slow
    ? { signal: AbortSignal.timeout(slowRouteTimeoutMs), retry: { maxAttempts: 1 } }
    : {};

  if (route.download) {
    const response = (await api(path, { parseJson: false })) as Response;
    const bytes = Buffer.from(await response.arrayBuffer());
    try {
      // Never overwrite an existing file.
      await writeFile(options.output as string, bytes, { flag: "wx" });
    } catch {
      return usage("--output must be a new file in a writable folder.");
    }
    return { file: options.output, bytes: bytes.length };
  }

  if (route.method === "GET") {
    return { result: await api(path, route.slow ? timing : undefined) };
  }

  let body = options.data === undefined ? {} : await readCommandData(options.data);
  if (typeof route.confirm === "function" && route.confirm(body) && !options.yes) {
    return confirmationRequired(commandName);
  }
  if (route.approval) {
    // --yes is the approval; never send one the user withheld in --data.
    if (body[route.approval] !== undefined && body[route.approval] !== true) {
      return usage(`Remove ${route.approval} from --data; --yes approves ${commandName}.`);
    }
    body = { ...body, [route.approval]: true };
  }

  let key: string | undefined;
  if (route.idempotency) {
    const bodyKey = body.idempotencyKey;
    if (
      bodyKey !== undefined &&
      (typeof bodyKey !== "string" || !idempotencyKeyPattern.test(bodyKey))
    ) {
      return usage("idempotencyKey in --data must be 1-128 letters, digits, or _.:- characters.");
    }
    if (route.idempotency === "uuid-body" && bodyKey !== undefined && !uuidPattern.test(bodyKey)) {
      return usage("idempotencyKey in --data must be a UUID for this command.");
    }
    const flagKey = options["idempotency-key"];
    if (flagKey !== undefined && bodyKey !== undefined && flagKey !== bodyKey) {
      return usage("--idempotency-key differs from the idempotencyKey in --data. Use one key.");
    }
    key = flagKey ?? bodyKey ?? randomUUID();
    if (flagKey === undefined && bodyKey === undefined) {
      process.stderr.write(`Retry key: --idempotency-key ${key}\n`);
    }
    if (route.idempotency !== "header" && bodyKey === undefined) {
      body = { ...body, idempotencyKey: key };
    }
  }

  try {
    const result = await api(path, {
      method: route.method,
      ...(route.body ? { body } : {}),
      ...(key ? { idempotencyKey: key } : {}),
      ...(key && !route.manualRetry ? {} : { retry: { maxAttempts: 1 } }),
      ...timing,
    });
    return { result: result ?? null };
  } catch (error) {
    if (!outcomeUnknown(error)) {
      throw error;
    }
    const recovery = !key
      ? "Check whether it was applied before running it again."
      : route.manualRetry
        ? `Check whether it was applied. If it was not, run it again with --idempotency-key ${key}.`
        : `Retry with the same request and --idempotency-key ${key}.`;
    throw new CliError("OUTCOME_UNKNOWN", `Corely did not confirm ${commandName}. ${recovery}`);
  }
}
