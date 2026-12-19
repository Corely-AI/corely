#!/usr/bin/env node
import { parseArgs, stripVTControlCharacters } from "node:util";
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
import { crmHelp, parseCrmCommand, runCrmCommand } from "./crm-commands";
import { parseCrmImportCommand, runCrmImportCommand } from "./crm-import-commands";
import { CliError } from "./errors";

const help = `Corely CLI

Commands
  corely auth login
  corely auth logout [--json]
  corely workspaces list [--json]
  corely whoami [--workspace <id-or-slug>] [--json]

CRM import (each command requires --workspace <id-or-slug> and supports --json)
  corely crm imports upload <csv> [--destination <type>] [--delimiter <value>] [--upload-key <key>]
  corely crm imports list
  corely crm imports preview <id> [--mapping <json-file>]
  corely crm imports status <id>
  corely crm imports rows <id> [--offset <n>]
  corely crm imports apply <id> --preview-version <n> --yes

CRM records (each command requires --workspace <id-or-slug> and supports --json)
  corely crm <resource> <action> [<id>...] [--data <json | @file | ->] [--query key=value]
    [--output <file>] [--idempotency-key <key>] [--yes]
  Run corely crm --help to list every resource and action.
  CSV imports use the dedicated corely crm imports commands above.

Agent access
  corely agent prepare --tenant <id> --workspace <id>
  corely grants create --tenant <id> --workspace <id> --agent <id> --name <name>
    --fingerprint <hash> --operation <operation-id> [--minutes <1-60>]
  corely grants list --tenant <id> --workspace <id>
  corely grants revoke --tenant <id> --workspace <id> --agent <id>
  corely capabilities list --tenant <id> --workspace <id> --agent <id>
  corely capabilities describe <operation-id> --tenant <id> --workspace <id> --agent <id>
  corely operations run <operation-id> --tenant <id> --workspace <id> --agent <id>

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

function terminalLabel(value: string): string {
  return stripVTControlCharacters(value).replace(/\s+/g, " ").trim();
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
      tenant: { type: "string" },
      agent: { type: "string" },
      name: { type: "string" },
      fingerprint: { type: "string" },
      operation: { type: "string", multiple: true },
      minutes: { type: "string" },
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
    },
  });
  const command = positionals.join(" ");
  if (values.version) {
    emit({ version: metadata.version }, metadata.version);
    return;
  }
  if (positionals[0] === "crm" && (values.help || positionals.length === 1)) {
    const text = `Corely CLI CRM commands\n\n${crmHelp()}\n\n--data takes inline JSON, @path for a JSON file, or - for stdin.\nRequest bodies follow the Corely API schemas for each route.`;
    emit({ help: text }, text);
    return;
  }
  if (values.help || !command) {
    emit({ help }, help);
    return;
  }
  if (["agent", "grants", "capabilities", "operations"].includes(positionals[0])) {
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
    positionals[0] === "crm" && !legacyImport ? parseCrmCommand(positionals, values) : undefined;
  if (crmRecord) {
    for (const key of legacyImportOptions) {
      if (values[key] !== undefined) {
        throw new CliError("USAGE", `--${key} is only for corely crm imports commands.`);
      }
    }
  }
  if (
    !crm &&
    !crmRecord &&
    !["auth login", "auth logout", "whoami", "workspaces list"].includes(command)
  ) {
    throw new CliError("USAGE", "Unknown command. Run corely --help.");
  }
  if (!crm && !crmRecord && values.workspace !== undefined && command !== "whoami") {
    throw new CliError("USAGE", "--workspace is supported by whoami.");
  }
  if (command === "auth login" && (json || !process.stdin.isTTY || !process.stderr.isTTY)) {
    throw new CliError("INTERACTION_REQUIRED", "Run corely auth login in an interactive terminal.");
  }

  const origin = getOrigin();
  const credentials = await credentialEntry(origin);
  const token = credentials.get();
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
    emit({ signedIn: true }, "Signed in. Run corely workspaces list to see your workspaces.");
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
  emit(
    {
      user: { id: account.userId, email: account.email, name: account.name },
      tenantId: workspace.tenantId,
      workspace,
    },
    `${terminalLabel(account.email)}
Workspace ${terminalLabel(workspace.name)} (${workspace.id})
Tenant ${workspace.tenantId}`
  );
}

/** Turns an API problem-details body into a short, terminal-safe error. */
function apiProblem(status: number, body: unknown) {
  const problem =
    typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {};
  const text = [problem.detail, problem.message, problem.title].find(
    (value): value is string => typeof value === "string" && value.trim() !== ""
  );
  const code =
    typeof problem.code === "string" && /^[A-Za-z0-9_.:-]{1,64}$/.test(problem.code)
      ? problem.code
      : status === 404
        ? "NOT_FOUND"
        : status === 409
          ? "CONFLICT"
          : "INVALID_REQUEST";
  const fallback =
    status === 404
      ? "Corely could not find that record."
      : status === 409
        ? "The record changed or the request conflicts with its state. Fetch it and retry."
        : "Corely rejected the request. Check the --data fields against the API schema.";
  return new CliError(code, text ? terminalLabel(text).slice(0, 300) : fallback);
}

try {
  await run();
} catch (error) {
  let failure = error;
  if (error instanceof HttpError) {
    failure =
      error.status === 401
        ? ["capabilities", "operations"].includes(args.find((arg) => !arg.startsWith("-")) ?? "")
          ? new CliError(
              "AGENT_ACCESS_REQUIRED",
              "The agent grant is unavailable. Ask your workspace manager to verify access."
            )
          : new CliError("AUTH_REQUIRED", "Sign-in expired. Run corely auth login again.")
        : error.status === 403
          ? new CliError("ACCESS_DENIED", "Corely denied access to this account or workspace.")
          : args[0] === "crm" && [400, 404, 409, 422].includes(error.status ?? 0)
            ? apiProblem(error.status ?? 0, error.body)
            : args[0] === "crm" && [502, 503, 504].includes(error.status ?? 0)
              ? new CliError(
                  "UPSTREAM_UNAVAILABLE",
                  "Corely did not answer in time. Try again in a moment."
                )
              : new CliError(
                  "REQUEST_FAILED",
                  "Corely could not complete this request. Check the sign-in origin and try again."
                );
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
