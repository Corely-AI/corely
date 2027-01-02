#!/usr/bin/env node
import { parseArgs } from "node:util";
import { HttpError, request } from "@corely/api-client";
import {
  CliSsoAccountSchema,
  CliSsoSessionSchema,
  SsoHandleSchema,
  SsoRedirectSchema,
} from "@corely/contracts/identity/sso";
import metadata from "../package.json";
import { runAgentCommand } from "./agent-commands";
import { authorizeInBrowser } from "./browser-login";
import {
  classesCommandList,
  classesHelp,
  parseClassesCommand,
  runClassesCommand,
} from "./classes-commands";
import {
  crmAudienceHelp,
  crmAudienceOnlyFlags,
  isCrmAudienceCommand,
  parseCrmAudienceCommand,
  runCrmAudienceCommand,
} from "./crm-audience-commands";
import { crmHelp, parseCrmCommand, runCrmCommand } from "./crm-commands";
import { parseCrmImportCommand, runCrmImportCommand } from "./crm-import-commands";
import { CliError, crmApiProblem, terminalLabel } from "./errors";
import {
  expenseReceiptHelp,
  parseExpenseReceiptCommand,
  runExpenseReceiptCommand,
} from "./expense-receipt-commands";
import {
  financeApiProblem,
  financeBatchHelp,
  parseFinanceBatchCommand,
  runFinanceBatchCommand,
} from "./finance-batch-commands";

import {
  financeRegisterHelp,
  isFinanceRegisterCommand,
  parseFinanceRegisterCommand,
  runFinanceRegisterCommand,
} from "./finance-register-commands";

import {
  financeDocumentHelp,
  isFinanceDocumentCommand,
  parseFinanceDocumentCommand,
  runFinanceDocumentCommand,
} from "./finance-document-commands";
import {
  financeInboxHelp,
  financeInboxOnlyFlags,
  financeInboxSharedFlags,
  parseFinanceInboxCommand,
  runFinanceInboxCommand,
} from "./finance-inbox-commands";
import { describeSessionExpiry, readSessionExpiry } from "./session-expiry";

const crmImportHelp = `CRM import (each command requires --workspace <id-or-slug> and supports --json)
  corely crm imports upload <csv> [--destination <type>] [--delimiter <value>] [--upload-key <key>]
  corely crm imports list
  corely crm imports preview <id> [--mapping <json-file>]
  corely crm imports status <id>
  corely crm imports rows <id> [--offset <n>]
  corely crm imports apply <id> --preview-version <n> --yes`;

const help = `Corely CLI

Commands
  corely auth login
  corely auth logout [--json]
  corely workspaces list [--json]
  corely whoami [--workspace <id-or-slug>] [--json]

${crmImportHelp}

CRM contacts, segments and batch email (each command requires --workspace <id-or-slug>)
  corely crm contacts list|permission show|permission set
  corely crm segments list|create|show
  corely crm suppressions list|add
  corely crm batches create|preview|send|status
  Run corely crm --help for their flags.

CRM records (each command requires --workspace <id-or-slug> and supports --json)
  corely crm <resource> <action> [<id>...] [--data <json | @file | ->] [--query key=value]
    [--output <file>] [--idempotency-key <key>] [--yes]
  Run corely crm --help to list every resource and action.
  CSV imports use the dedicated corely crm imports commands above.

${classesHelp}

${expenseReceiptHelp}

${financeDocumentHelp}

${financeInboxHelp}

${financeRegisterHelp}

${financeBatchHelp}

Agent access
  corely agent prepare --tenant <id> --workspace <id>
  corely grants create --tenant <id> --workspace <id> --agent <id> --name <name>
    --fingerprint <hash> --operation <operation-id> [--minutes <1-60>]
  corely grants list --tenant <id> --workspace <id>
  corely grants revoke --tenant <id> --workspace <id> --agent <id>
  corely capabilities list --tenant <id> --workspace <id> --agent <id>
  corely capabilities describe <operation-id> --tenant <id> --workspace <id> --agent <id>
  corely operations run <operation-id> --tenant <id> --workspace <id> --agent <id>
    [--data <json | @file | ->] [--json]

Scheduled support
  corely agent prepare --scheduled --tenant <id> --workspace <id>
  corely grants create --scheduled --tenant <id> --workspace <id> --agent <id>
    --name <name> --fingerprint <hash> --operation <support-operation> --days <1-30>
  corely grants list --scheduled --tenant <id> --workspace <id>
  corely grants renew --scheduled --tenant <id> --workspace <id> --agent <id> --days <1-30>
  corely grants revoke --scheduled --tenant <id> --workspace <id> --agent <id>
  Add --scheduled --run-id <uuid> to capabilities list, capabilities describe or operations run.

Set CORELY_URL to the HTTPS origin of your Corely sign-in page.
Use --help for usage and --version for the installed version.`;

type Account = ReturnType<typeof CliSsoAccountSchema.parse>;

const legacyImportActions = new Set(["upload", "list", "preview", "status", "rows", "apply"]);
const legacyImportOptions = [
  "destination",
  "delimiter",
  "mapping",
  "offset",
  "preview-version",
  "upload-key",
] as const;

function getOrigin(): string {
  try {
    const value = process.env.CORELY_URL ?? "";
    const url = new URL(value);
    if (url.protocol === "https:" && (value === url.origin || value === `${url.origin}/`)) {
      return url.origin;
    }
  } catch {
    // Report the same configuration error for absent and malformed origins.
  }
  throw new CliError("CONFIG_REQUIRED", "Set CORELY_URL to your Corely HTTPS sign-in origin.");
}

function api(
  origin: string,
  path: string,
  options: Omit<Parameters<typeof request>[0], "url"> = {}
) {
  return request({
    ...options,
    url: `${origin}/sso/cli/${path}`,
    redirect: "error",
    signal: options.signal ?? AbortSignal.timeout(15_000),
  });
}

async function credentialEntry(account: string, service = "Corely CLI") {
  try {
    const { Entry } = await import("@napi-rs/keyring");
    const entry = new Entry(service, account);
    return {
      get() {
        try {
          const parsed = SsoHandleSchema.safeParse(entry.getPassword());
          return parsed.success ? parsed.data : null;
        } catch {
          throw new CliError(
            "CREDENTIAL_STORE_UNAVAILABLE",
            "Could not read the OS credential store."
          );
        }
      },
      save(token: string) {
        try {
          entry.setPassword(token);
        } catch {
          throw new CliError(
            "CREDENTIAL_STORE_UNAVAILABLE",
            "Could not save to the OS credential store."
          );
        }
      },
      remove() {
        try {
          entry.deleteCredential();
        } catch {
          throw new CliError(
            "CREDENTIAL_STORE_UNAVAILABLE",
            "Could not clear the OS credential store."
          );
        }
      },
    };
  } catch {
    throw new CliError(
      "CREDENTIAL_STORE_UNAVAILABLE",
      "Unlock your OS credential store and try again."
    );
  }
}

function selectWorkspace(workspaces: Account["workspaces"], target?: string) {
  if (target) {
    const matches = workspaces.filter(
      (workspace) => workspace.id === target || workspace.slug === target
    );
    if (matches.length === 1) {
      return matches[0];
    }
    if (!matches.length) {
      throw new CliError(
        "WORKSPACE_UNAVAILABLE",
        "Workspace is unavailable. Run corely workspaces list."
      );
    }
  } else if (workspaces.length === 1) {
    return workspaces[0];
  } else if (!workspaces.length) {
    throw new CliError("WORKSPACE_UNAVAILABLE", "You do not have access to a workspace.");
  }
  throw new CliError(
    "WORKSPACE_REQUIRED",
    "Select a workspace by ID with --workspace. Run corely workspaces list."
  );
}

const args = process.argv.slice(2);
const json = args.includes("--json");
let commandGroup: string | undefined;
let scheduledSupportCommand = false;
let commandResource: string | undefined;
let financeDocumentCommand = false;

function emit(data: unknown, display: string) {
  process.stdout.write(`${json ? JSON.stringify({ ok: true, data }) : display}\n`);
}

async function run() {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      json: { type: "boolean" },
      help: { type: "boolean", short: "h" },
      version: { type: "boolean", short: "v" },
      workspace: { type: "string" },
      revision: { type: "string" },
      tenant: { type: "string" },
      agent: { type: "string" },
      name: { type: "string" },
      fingerprint: { type: "string" },
      operation: { type: "string", multiple: true },
      minutes: { type: "string" },
      scheduled: { type: "boolean" },
      days: { type: "string" },
      "run-id": { type: "string" },
      destination: { type: "string" },
      delimiter: { type: "string" },
      mapping: { type: "string" },
      offset: { type: "string" },
      "preview-version": { type: "string" },
      "upload-key": { type: "string" },
      yes: { type: "boolean" },
      data: { type: "string" },
      query: { type: "string", multiple: true },
      output: { type: "string" },
      "idempotency-key": { type: "string" },
      "audience-fingerprint": { type: "string" },
      kind: { type: "string" },
      q: { type: "string" },
      tag: { type: "string", multiple: true },
      match: { type: "string" },
      field: { type: "string", multiple: true },
      permission: { type: "string", multiple: true },
      count: { type: "boolean" },
      cursor: { type: "string" },
      "page-size": { type: "string" },
      basis: { type: "string" },
      source: { type: "string" },
      sources: { type: "string" },
      selection: { type: "string" },
      reason: { type: "string" },
      "granted-at": { type: "string" },
      description: { type: "string" },
      note: { type: "string" },
      mailbox: { type: "string" },
      segment: { type: "string" },
      subject: { type: "string" },
      text: { type: "string" },
      html: { type: "string" },
      rate: { type: "string" },
      contact: { type: "string" },
      action: { type: "string" },
      "from-date": { type: "string" },
      "to-date": { type: "string" },
      "review-status": { type: "string" },
      "date-field": { type: "string" },
      order: { type: "string" },
      status: { type: "string" },
      overdue: { type: "boolean" },
      supplier: { type: "string" },
      category: { type: "string" },
      audience: { type: "string" },
    },
  });
  [commandGroup, commandResource] = positionals;
  const financeRegisterCommand = isFinanceRegisterCommand(positionals);
  financeDocumentCommand = !financeRegisterCommand && isFinanceDocumentCommand(positionals);
  const command = positionals.join(" ");
  if (values.version) {
    emit({ version: metadata.version }, metadata.version);
    return;
  }
  if (positionals[0] === "crm" && (values.help || positionals.length === 1)) {
    const leadOnly = positionals[1] === "leads";
    const commands = leadOnly
      ? `Corely CLI lead commands\n\n${crmHelp(true)}`
      : `Corely CLI CRM commands\n\n${crmHelp()}\n\n${crmAudienceHelp}\n\n${crmImportHelp}`;
    const text = `${commands}\n\n--data takes inline JSON, @path for a JSON file, or - for stdin.\nRequest bodies follow the Corely API schemas for each route.`;
    emit({ help: text }, text);
    return;
  }
  if (positionals[0] === "classes" && (values.help || positionals.length === 1)) {
    const text = `Corely CLI classes commands\n\n${classesCommandList()}\n\n--data takes inline JSON, @path for a JSON file, or - for stdin.\nRequest bodies follow the Corely API schemas for each route.\nBilling and invoices stay in the web app.`;
    emit({ help: text }, text);
    return;
  }
  if (positionals[0] === "finance" && (values.help || positionals.length === 1)) {
    const text = `${financeInboxHelp}\n\n${financeDocumentHelp}\n\n${financeRegisterHelp}\n\n${financeBatchHelp}`;
    emit({ help: text }, text);
    return;
  }
  if (values.help || !command) {
    emit({ help }, help);
    return;
  }
  if (financeRegisterCommand) {
    const finance = parseFinanceRegisterCommand(positionals, values);
    const origin = getOrigin();
    const accessToken = (await credentialEntry(origin)).get();
    if (!accessToken) {
      throw new CliError("AUTH_REQUIRED", "Sign in first with corely auth login.");
    }
    const account = CliSsoAccountSchema.parse(await api(origin, "account", { accessToken }));
    const workspace = selectWorkspace(account.workspaces, values.workspace);
    const result = await runFinanceRegisterCommand(finance, (path, options) =>
      api(origin, path, {
        ...options,
        accessToken,
        tenantId: workspace.tenantId,
        workspaceId: workspace.id,
      })
    );
    const scoped = { workspace: { id: workspace.id, name: workspace.name }, ...result };
    emit(scoped, JSON.stringify(scoped, null, 2));
    return;
  }
  const financeInbox =
    positionals[0] === "finance" && positionals[1] === "inbox"
      ? parseFinanceInboxCommand(positionals, values)
      : undefined;
  if (!financeInbox && financeInboxOnlyFlags.some((flag) => values[flag] !== undefined)) {
    throw new CliError(
      "USAGE",
      "Finance inbox filters are available with corely finance inbox list."
    );
  }
  if (
    (positionals[0] !== "finance" || positionals[1] !== "batches") &&
    (values.sources !== undefined || values.selection !== undefined)
  ) {
    throw new CliError(
      "USAGE",
      "--sources and --selection are available for finance batches commands."
    );
  }
  if (["agent", "grants", "capabilities", "operations"].includes(positionals[0])) {
    scheduledSupportCommand = values.scheduled === true;
    const origin = getOrigin();
    const result = await runAgentCommand(
      positionals,
      values,
      (path, options) => api(origin, path, options),
      (account) => credentialEntry(JSON.stringify([origin, account]), "Corely CLI Agent"),
      async () => {
        const token = (await credentialEntry(origin)).get();
        if (!token) {
          throw new CliError("AUTH_REQUIRED", "Sign in first with corely auth login.");
        }
        return token;
      }
    );
    emit(result, JSON.stringify(result, null, 2));
    return;
  }
  const financeDocument = financeDocumentCommand
    ? parseFinanceDocumentCommand(positionals, values)
    : undefined;
  if (financeDocument) {
    const allowed = new Set([
      "workspace",
      "json",
      "yes",
      "data",
      "revision",
      "upload-key",
      "idempotency-key",
    ]);
    const unknownOption = Object.keys(values).find((key) => !allowed.has(key));
    if (unknownOption) {
      throw new CliError(
        "USAGE",
        "Unexpected option for a finance document command. Run corely --help."
      );
    }
  }
  if (!financeDocument && values.revision !== undefined) {
    throw new CliError("USAGE", "--revision is available for finance document commands.");
  }
  const audience = isCrmAudienceCommand(positionals)
    ? parseCrmAudienceCommand(positionals, values)
    : undefined;
  const receipts =
    positionals[0] === "expenses" ? parseExpenseReceiptCommand(positionals, values) : undefined;
  const financeBatch =
    positionals[0] === "finance" && positionals[1] === "batches"
      ? parseFinanceBatchCommand(positionals, values)
      : undefined;
  const finance = financeBatch ?? financeInbox;
  if (!audience) {
    for (const key of crmAudienceOnlyFlags) {
      if (
        values[key] !== undefined &&
        !((receipts || financeBatch) && key === "cursor") &&
        !(financeInbox && financeInboxSharedFlags.has(key))
      ) {
        throw new CliError(
          "USAGE",
          `--${key} is only for corely crm contacts, segments, suppressions and batches commands.`
        );
      }
    }
  }
  const legacyImport =
    positionals[0] === "crm" &&
    positionals[1] === "imports" &&
    legacyImportActions.has(positionals[2]);
  if (legacyImport) {
    for (const key of ["data", "query", "output", "idempotency-key"] as const) {
      if (values[key] !== undefined) {
        throw new CliError("USAGE", `--${key} is unavailable for crm imports ${positionals[2]}.`);
      }
    }
  }
  const crm = legacyImport ? parseCrmImportCommand(positionals, values) : undefined;
  const crmRecord =
    positionals[0] === "crm" && !legacyImport && !audience
      ? parseCrmCommand(positionals, values)
      : undefined;
  if (receipts) {
    for (const key of ["data", "query", "output", "idempotency-key", "yes"] as const) {
      if (values[key] !== undefined) {
        throw new CliError("USAGE", `--${key} is unavailable for expenses receipts commands.`);
      }
    }
    for (const key of legacyImportOptions) {
      if (key !== "upload-key" && values[key] !== undefined) {
        throw new CliError("USAGE", `--${key} is only for corely crm imports commands.`);
      }
    }
  }
  const classes =
    positionals[0] === "classes" ? parseClassesCommand(positionals, values) : undefined;
  if (crmRecord || classes) {
    for (const key of legacyImportOptions) {
      if (values[key] !== undefined) {
        throw new CliError("USAGE", `--${key} is only for corely crm imports commands.`);
      }
    }
  }
  if (
    !crm &&
    !crmRecord &&
    !classes &&
    !audience &&
    !receipts &&
    !financeDocument &&
    !finance &&
    !["auth login", "auth logout", "whoami", "workspaces list"].includes(command)
  ) {
    throw new CliError("USAGE", "Unknown command. Run corely --help.");
  }
  if (
    !crm &&
    !crmRecord &&
    !classes &&
    !audience &&
    !receipts &&
    !financeDocument &&
    !finance &&
    values.workspace !== undefined &&
    command !== "whoami"
  ) {
    throw new CliError("USAGE", "--workspace is supported by whoami.");
  }
  if (command === "auth login" && (json || !process.stdin.isTTY || !process.stderr.isTTY)) {
    throw new CliError("INTERACTION_REQUIRED", "Run corely auth login in an interactive terminal.");
  }

  const origin = getOrigin();
  const credentials = await credentialEntry(origin);
  const token = credentials.get();
  const sessionExpiry = (accessToken: string) =>
    readSessionExpiry(() => api(origin, "session", { accessToken }));
  if (command === "auth login") {
    process.stderr.write("Continue sign-in in your web browser.\n");
    const proof = await authorizeInBrowser(origin, async (input) => {
      const result = await api(origin, "start", { method: "POST", body: input });
      return SsoRedirectSchema.parse(result).redirectTo;
    });
    const result = await api(origin, "exchange", { method: "POST", body: proof });
    const { accessToken } = CliSsoSessionSchema.parse(result);
    try {
      if (token) {
        await api(origin, "logout", { method: "POST", accessToken: token, parseJson: false });
      }
      credentials.save(accessToken);
    } catch (error) {
      await api(origin, "logout", { method: "POST", accessToken, parseJson: false }).catch(
        () => {}
      );
      throw error;
    }
    // Sign-in already succeeded, so a failed lookup only hides the expiry.
    const expiresAt = await sessionExpiry(accessToken).catch(() => null);
    emit(
      { signedIn: true, session: { expiresAt } },
      `Signed in.${expiresAt ? ` Session expires ${describeSessionExpiry(expiresAt)}.` : ""} Run corely workspaces list to see your workspaces.`
    );
    return;
  }
  if (command === "auth logout") {
    if (token) {
      await api(origin, "logout", { method: "POST", accessToken: token, parseJson: false });
      credentials.remove();
    }
    emit({ signedIn: false }, "Signed out of Corely CLI.");
    return;
  }
  if (!token) {
    throw new CliError("AUTH_REQUIRED", "Sign in first with corely auth login.");
  }

  const account = CliSsoAccountSchema.parse(await api(origin, "account", { accessToken: token }));
  if (command === "workspaces list") {
    const lines = account.workspaces.map(
      ({ id, name, tenantId, slug }) =>
        `${terminalLabel(name)}	${id}	${tenantId}${slug ? `	${slug}` : ""}`
    );
    emit(
      { workspaces: account.workspaces },
      lines.length ? lines.join("\n") : "No accessible workspaces."
    );
    return;
  }
  const workspace = selectWorkspace(account.workspaces, values.workspace);
  if (financeBatch) {
    const result = await runFinanceBatchCommand(
      financeBatch,
      (path, options) =>
        api(origin, path, {
          ...options,
          accessToken: token,
          tenantId: workspace.tenantId,
          workspaceId: workspace.id,
        }),
      origin
    );
    emit({ workspace: { id: workspace.id }, ...result.data }, result.display);
    if (result.exitCode) {
      process.exitCode = result.exitCode;
      if (json) {
        process.stderr.write("Some payment items require review.\n");
      }
    }
    return;
  }
  if (financeInbox) {
    const result = await runFinanceInboxCommand(financeInbox, (path, options) =>
      api(origin, path, {
        ...options,
        accessToken: token,
        tenantId: workspace.tenantId,
        workspaceId: workspace.id,
      })
    );
    emit({ workspace: { id: workspace.id, name: workspace.name }, ...result.data }, result.display);
    return;
  }
  if (crm) {
    const result = await runCrmImportCommand(crm, values, (path, options) =>
      api(origin, path, {
        ...options,
        accessToken: token,
        tenantId: workspace.tenantId,
        workspaceId: workspace.id,
      })
    );
    const scoped = { workspace: { id: workspace.id, name: workspace.name }, ...result };
    emit(scoped, JSON.stringify(scoped, null, 2));
    return;
  }
  if (receipts) {
    const result = await runExpenseReceiptCommand(receipts, values, (path, options) =>
      api(origin, path, {
        ...options,
        accessToken: token,
        tenantId: workspace.tenantId,
        workspaceId: workspace.id,
      })
    );
    const scoped = { workspace: { id: workspace.id, name: workspace.name }, ...result };
    emit(scoped, JSON.stringify(scoped, null, 2));
    return;
  }
  if (financeDocument) {
    const result = await runFinanceDocumentCommand(financeDocument, values, (path, options) =>
      api(origin, path, {
        ...options,
        accessToken: token,
        tenantId: workspace.tenantId,
        workspaceId: workspace.id,
      })
    );
    emit(result, JSON.stringify(result, null, 2));
    return;
  }
  if (audience) {
    const result = await runCrmAudienceCommand(audience, values, (path, options) =>
      api(origin, path, {
        ...options,
        accessToken: token,
        tenantId: workspace.tenantId,
        workspaceId: workspace.id,
      })
    );
    const scoped = { workspace: { id: workspace.id, name: workspace.name }, ...result.data };
    emit(scoped, result.display ?? JSON.stringify(scoped, null, 2));
    return;
  }
  if (crmRecord) {
    const result = await runCrmCommand(crmRecord, values, workspace.id, (path, options) =>
      api(origin, path, {
        ...options,
        accessToken: token,
        tenantId: workspace.tenantId,
        workspaceId: workspace.id,
      })
    );
    const scoped = { workspace: { id: workspace.id, name: workspace.name }, ...result };
    emit(scoped, JSON.stringify(scoped, null, 2));
    return;
  }
  if (classes) {
    const result = await runClassesCommand(classes, values, workspace.id, (path, options) =>
      api(origin, path, {
        ...options,
        accessToken: token,
        tenantId: workspace.tenantId,
        workspaceId: workspace.id,
      })
    );
    const scoped = { workspace: { id: workspace.id, name: workspace.name }, ...result };
    emit(scoped, JSON.stringify(scoped, null, 2));
    return;
  }
  const expiresAt = await sessionExpiry(token);
  emit(
    {
      user: { id: account.userId, email: account.email, name: account.name },
      tenantId: workspace.tenantId,
      workspace,
      session: { expiresAt },
    },
    `${terminalLabel(account.email)}
Workspace ${terminalLabel(workspace.name)} (${workspace.id})
Tenant ${workspace.tenantId}${expiresAt ? `\nSession expires ${describeSessionExpiry(expiresAt)}` : ""}`
  );
}

try {
  await run();
} catch (error) {
  let failure = error;
  if (error instanceof HttpError && commandGroup === "finance" && commandResource === "batches") {
    failure = financeApiProblem(error);
  } else if (error instanceof HttpError) {
    failure =
      error.status === 401
        ? commandGroup === "capabilities" || commandGroup === "operations"
          ? new CliError(
              "AGENT_ACCESS_REQUIRED",
              "The agent grant is unavailable. Ask your workspace manager to verify access."
            )
          : new CliError("AUTH_REQUIRED", "Sign-in expired. Run corely auth login again.")
        : error.status === 403
          ? new CliError("ACCESS_DENIED", "Corely denied access to this account or workspace.")
          : (commandGroup === "crm" ||
                commandGroup === "classes" ||
                scheduledSupportCommand ||
                commandGroup === "operations" ||
                commandGroup === "finance" ||
                commandGroup === "expenses") &&
              [400, 404, 409, 422].includes(error.status ?? 0)
            ? crmApiProblem(error.status ?? 0, error.body)
            : (commandGroup === "crm" ||
                  commandGroup === "classes" ||
                  commandGroup === "expenses" ||
                  commandGroup === "finance") &&
                [502, 503, 504].includes(error.status ?? 0)
              ? new CliError(
                  "UPSTREAM_UNAVAILABLE",
                  "Corely did not answer in time. Try again in a moment."
                )
              : new CliError(
                  "REQUEST_FAILED",
                  "Corely could not complete this request. Check the sign-in origin and try again."
                );
    if (financeDocumentCommand && error.status !== 401 && error.status !== 403) {
      if (error.status === 404) {
        failure = new CliError(
          "NOT_FOUND",
          "This document or command is unavailable for the selected workspace. Verify the source and server support."
        );
      } else if (error.status === 409) {
        failure = new CliError(
          "CONFLICT",
          "The document changed or the command conflicts with its state. Preview it again."
        );
      } else if ([400, 413, 415, 422].includes(error.status ?? 0)) {
        failure = new CliError(
          "INVALID_REQUEST",
          "Corely rejected the document or command details. Check the original format, required fields and payer choice."
        );
      }
    }
  } else if (
    error instanceof TypeError &&
    "code" in error &&
    typeof error.code === "string" &&
    error.code.startsWith("ERR_PARSE_ARGS")
  ) {
    failure = new CliError("USAGE", "Invalid command options. Run corely --help.");
  }
  const details =
    failure instanceof CliError
      ? { code: failure.code, message: failure.message }
      : {
          code: "REQUEST_FAILED",
          message: "Could not complete the request. Check the sign-in origin and try again.",
        };
  if (json) {
    process.stdout.write(`${JSON.stringify({ ok: false, error: details })}\n`);
  } else {
    process.stderr.write(`${details.message}\n`);
  }
  process.exitCode = details.code === "USAGE" ? 2 : 1;
}
