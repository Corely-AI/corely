import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { request } from "@corely/api-client";
import {
  cliAgentProof,
  CliAgentIdSchema,
  CliCapabilitySchema,
  CliGrantInputSchema,
  CliGrantScopeSchema,
  CliGrantSchema,
  CliOperationIdSchema,
  CliScheduledSupportCredentialSchema,
  CliScheduledSupportGrantInputSchema,
  CliScheduledSupportGrantSchema,
  CliScheduledSupportOperationSchema,
  CliScheduledSupportRenewInputSchema,
  CliScheduledSupportRunSchema,
  cliScheduledSupportProof,
  type CliGrantScope,
} from "@corely/contracts/identity/sso";
import { CliError } from "./errors";
import { readCommandData } from "./command-data";

type AgentOptions = {
  tenant?: string;
  workspace?: string;
  agent?: string;
  name?: string;
  fingerprint?: string;
  operation?: string[];
  minutes?: string;
  scheduled?: boolean;
  days?: string;
  "run-id"?: string;
  data?: string;
};
type Api = (path: string, options: Omit<Parameters<typeof request>[0], "url">) => Promise<unknown>;
type Keyring = (account: string) => Promise<{ get(): string | null; save(secret: string): void }>;

export async function runAgentCommand(
  commands: string[],
  options: AgentOptions,
  api: Api,
  keyring: Keyring,
  managerToken: () => Promise<string>
) {
  const scope = CliGrantScopeSchema.safeParse({
    tenantId: options.tenant,
    workspaceId: options.workspace,
  });
  if (!scope.success) {
    throw new CliError(
      "USAGE",
      "Specify --tenant and --workspace with the exact IDs from workspaces list."
    );
  }
  const scheduledPath = "scheduled-support/";
  const scopeKey = (id: string) =>
    JSON.stringify([
      scope.data.tenantId,
      scope.data.workspaceId,
      id,
      ...(options.scheduled ? ["scheduled-support"] : []),
    ]);
  const pathQuery = new URLSearchParams(scope.data).toString();
  const [group, command, operation] = commands;
  const setsDuration =
    options.scheduled && group === "grants" && ["create", "renew"].includes(command);
  if (
    (options.scheduled && options.minutes !== undefined) ||
    (options.days !== undefined && !setsDuration)
  ) {
    throw new CliError(
      "USAGE",
      "Use --days for scheduled grant creation or renewal and --minutes for interactive grants."
    );
  }
  if (
    options["run-id"] !== undefined &&
    (!options.scheduled || !["operations", "capabilities"].includes(group))
  ) {
    throw new CliError(
      "USAGE",
      "--run-id is supported by scheduled capability and operation commands."
    );
  }
  if (options.data !== undefined && (group !== "operations" || command !== "run")) {
    throw new CliError("USAGE", "--data is supported by corely operations run.");
  }
  if (group === "agent" && command === "prepare" && commands.length === 2) {
    const agentId = randomUUID();
    const secret = randomBytes(32).toString("base64url");
    const entry = await keyring(scopeKey(agentId));
    entry.save(secret);
    return {
      ...scope.data,
      agentId,
      fingerprint: createHash("sha256")
        .update(
          (options.scheduled ? cliScheduledSupportProof : cliAgentProof)(
            scope.data,
            agentId,
            secret
          )
        )
        .digest("hex"),
    };
  }

  if (group === "grants" && commands.length === 2) {
    if (options.scheduled) {
      return runScheduledGrantCommand(command, options, scope.data, api, managerToken);
    }
    if (command === "list") {
      const accessToken = await managerToken();
      return CliGrantSchema.array().parse(await api(`grants?${pathQuery}`, { accessToken }));
    }
    if (command === "create") {
      const input = CliGrantInputSchema.safeParse({
        ...scope.data,
        agentId: options.agent,
        name: options.name,
        fingerprint: options.fingerprint,
        operations: options.operation,
        durationMinutes: Number(options.minutes ?? "30"),
      });
      if (!input.success) {
        throw new CliError(
          "USAGE",
          "Specify --agent, --name, --fingerprint and one or more --operation flags. Duration is 1 to 60 minutes."
        );
      }
      const accessToken = await managerToken();
      return CliGrantSchema.parse(
        await api("grants", { accessToken, method: "POST", body: input.data })
      );
    }
    if (command === "revoke") {
      const agentId = requireAgent(options.agent);
      const accessToken = await managerToken();
      return CliGrantSchema.parse(
        await api(`grants/${agentId}/revoke`, {
          accessToken,
          method: "POST",
          body: scope.data,
        })
      );
    }
  }

  const list = group === "capabilities" && command === "list" && commands.length === 2;
  const describe = group === "capabilities" && command === "describe" && commands.length === 3;
  const execute = group === "operations" && command === "run" && commands.length === 3;
  if (!list && !describe && !execute) {
    throw new CliError("USAGE", "Unknown agent command. Run corely --help.");
  }
  const requested = CliOperationIdSchema.safeParse(operation);
  if (!list && !requested.success) {
    throw new CliError("USAGE", "Specify a valid operation ID.");
  }
  const run = CliScheduledSupportRunSchema.safeParse(options["run-id"]);
  if (options.scheduled && !run.success) {
    throw new CliError("USAGE", "Specify --run-id with the same UUID for the scheduled run.");
  }
  const supportAction = CliScheduledSupportOperationSchema.safeParse(operation);
  if (options.scheduled && !list && !supportAction.success) {
    throw new CliError(
      "OPERATION_UNAVAILABLE",
      "This operation is unavailable to scheduled support agents."
    );
  }
  const agentId = requireAgent(options.agent);
  const secret = (await keyring(scopeKey(agentId))).get();
  if (!secret) {
    throw new CliError(
      "AGENT_CREDENTIAL_REQUIRED",
      "Prepare the agent on this account before running an operation."
    );
  }
  const input = execute && options.data !== undefined ? await readCommandData(options.data) : {};
  const scopeForRequest = { ...scope.data, ...(run.success ? { runId: run.data } : {}) };
  let accessToken = `corely-agent.${agentId}.${secret}`;
  let pathPrefix = "";
  if (options.scheduled) {
    pathPrefix = scheduledPath;
    const execution = CliScheduledSupportCredentialSchema.parse(
      await api(`${pathPrefix}credentials`, {
        accessToken: `corely-support-agent.${agentId}.${secret}`,
        method: "POST",
        body: { ...scopeForRequest, action: execute ? operation : "capabilities" },
      })
    );
    accessToken = `corely-support-run.${agentId}.${execution.secret}`;
  }
  if (execute && requested.success) {
    return api(`${pathPrefix}operations/${requested.data}`, {
      accessToken,
      method: "POST",
      body: {
        ...scopeForRequest,
        input,
      },
    });
  }
  const capabilities = CliCapabilitySchema.array().parse(
    await api(`${pathPrefix}capabilities?${new URLSearchParams(scopeForRequest)}`, { accessToken })
  );
  if (list) {
    return capabilities;
  }
  const capability = capabilities.find(({ id }) => id === operation);
  if (!capability) {
    throw new CliError("OPERATION_UNAVAILABLE", "This operation is not available to the agent.");
  }
  return capability;
}

async function runScheduledGrantCommand(
  command: string,
  options: AgentOptions,
  scope: CliGrantScope,
  api: Api,
  managerToken: () => Promise<string>
) {
  const path = "scheduled-support/grants";
  if (command === "list") {
    return CliScheduledSupportGrantSchema.array().parse(
      await api(`${path}?${new URLSearchParams(scope)}`, { accessToken: await managerToken() })
    );
  }
  if (command === "create") {
    const input = CliScheduledSupportGrantInputSchema.safeParse({
      ...scope,
      agentId: options.agent,
      name: options.name,
      fingerprint: options.fingerprint,
      operations: options.operation,
      durationDays: Number(options.days),
    });
    if (!input.success) {
      throw new CliError(
        "USAGE",
        "Specify --agent, --name, --fingerprint, --days (1–30) and one or more eligible support --operation flags."
      );
    }
    return CliScheduledSupportGrantSchema.parse(
      await api(path, { accessToken: await managerToken(), method: "POST", body: input.data })
    );
  }
  if (command === "renew" || command === "revoke") {
    const agentId = requireAgent(options.agent);
    const renewal = CliScheduledSupportRenewInputSchema.safeParse({
      ...scope,
      durationDays: Number(options.days),
    });
    if (command === "renew" && !renewal.success) {
      throw new CliError(
        "USAGE",
        "Specify --days from 1 to 30 to renew a scheduled support grant."
      );
    }
    return CliScheduledSupportGrantSchema.parse(
      await api(`${path}/${agentId}/${command}`, {
        accessToken: await managerToken(),
        method: "POST",
        body: command === "renew" && renewal.success ? renewal.data : scope,
      })
    );
  }
  throw new CliError("USAGE", "Unknown scheduled support grant command. Run corely --help.");
}

function requireAgent(value?: string) {
  const agentId = CliAgentIdSchema.safeParse(value);
  if (!agentId.success) {
    throw new CliError("USAGE", "Specify the prepared agent ID with --agent.");
  }
  return agentId.data;
}
