import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  chmodSync,
  closeSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  rmdirSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";

export const sha = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
export const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
export const ticketId = /^[a-f0-9]{64}$/;
const sourcePath = /^[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*$/;
const operations = ["support.tickets.list", "support.tickets.read", "support.reply.propose"];
const allowedHostEnv = [
  "PATH",
  "Path",
  "SystemRoot",
  "SYSTEMROOT",
  "WINDIR",
  "TEMP",
  "TMP",
  "HOME",
  "USERPROFILE",
  "DOCKER_HOST",
  "DOCKER_CONTEXT",
  "DOCKER_CONFIG",
  "DOCKER_TLS_VERIFY",
  "DOCKER_CERT_PATH",
];
const toolEnv = Object.fromEntries(
  allowedHostEnv.flatMap((name) =>
    process.env[name] === undefined ? [] : [[name, process.env[name]]]
  )
);

export class RunFailure extends Error {
  constructor(category) {
    super(category);
    this.category = category;
  }
}

function assertConfig(valid) {
  if (!valid) throw new RunFailure("configuration-error");
}

function validPath(value) {
  return (
    typeof value === "string" &&
    value.length <= 260 &&
    sourcePath.test(value) &&
    value.split("/").every((segment) => ![".", "..", ".git"].includes(segment.toLowerCase()))
  );
}

function inside(parent, child) {
  const path = relative(parent, child);
  return !path || (!isAbsolute(path) && path !== ".." && !path.startsWith(".." + sep));
}

export function readConfig(path) {
  let config;
  try {
    config = JSON.parse(readFileSync(path, "utf8"));
    assertConfig(config && typeof config === "object");
    for (const key of ["checkout", "stateDir", "cliExecutable"]) {
      assertConfig(typeof config[key] === "string" && isAbsolute(config[key]));
    }
    if (config.cliEntry !== undefined) assertConfig(isAbsolute(config.cliEntry));
    const origin = new URL(config.corelyOrigin);
    assertConfig(origin.protocol === "https:" && config.corelyOrigin === origin.origin);
    for (const key of ["tenantId", "workspaceId"]) {
      assertConfig(typeof config[key] === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(config[key]));
    }
    assertConfig(typeof config.agentId === "string" && uuid.test(config.agentId));
    assertConfig(typeof config.revision === "string" && sha.test(config.revision));
    assertConfig(typeof config.image === "string" && /^sha256:[a-f0-9]{64}$/.test(config.image));
    assertConfig(typeof config.timeZone === "string" && config.timeZone.length <= 80);
    assertConfig(
      Array.isArray(config.sourcePaths) &&
        config.sourcePaths.length > 0 &&
        config.sourcePaths.length <= 20 &&
        config.sourcePaths.every(validPath)
    );
    new Intl.DateTimeFormat("en", { timeZone: config.timeZone });
    try {
      config.checkout = realpathSync(config.checkout);
      if (!lstatSync(config.checkout).isDirectory()) throw new RunFailure("source-unavailable");
    } catch {
      throw new RunFailure("source-unavailable");
    }
    // Resolve the existing parent before creating state, including symlinked parents.
    const stateParent = realpathSync(dirname(config.stateDir));
    config.stateDir = join(stateParent, basename(config.stateDir));
    assertConfig(
      !inside(config.checkout, config.stateDir) && !inside(config.stateDir, config.checkout)
    );
    mkdirSync(config.stateDir, { mode: 0o700, recursive: true });
    const info = lstatSync(config.stateDir);
    assertConfig(info.isDirectory() && !info.isSymbolicLink());
    assertConfig(process.platform === "win32" || (info.mode & 0o077) === 0);
    assertConfig(!/[\0\r\n,"]/.test(config.stateDir));
    return config;
  } catch (error) {
    if (error instanceof RunFailure) throw error;
    throw new RunFailure("configuration-error");
  }
}

function run(executable, args, options = {}) {
  return spawnSync(executable, args, {
    cwd: options.cwd,
    env: options.env ?? toolEnv,
    input: options.input,
    timeout: options.timeout ?? 30_000,
    maxBuffer: options.maxBuffer ?? 256 * 1024,
    windowsHide: true,
    stdio: ["pipe", "pipe", "ignore"],
  });
}

export function cliRequest(config, runId, action, input) {
  if (action !== "capabilities" && !operations.includes(action))
    throw new RunFailure("protocol-error");
  const command =
    action === "capabilities" ? ["capabilities", "list"] : ["operations", "run", action];
  const result = run(
    config.cliExecutable,
    [
      ...(config.cliEntry ? [config.cliEntry] : []),
      ...command,
      "--scheduled",
      "--tenant",
      config.tenantId,
      "--workspace",
      config.workspaceId,
      "--agent",
      config.agentId,
      "--run-id",
      runId,
      "--json",
      ...(input === undefined ? [] : ["--data", "-"]),
    ],
    {
      env: { ...process.env, CORELY_URL: config.corelyOrigin },
      input: input === undefined ? undefined : JSON.stringify(input),
    }
  );
  if (result.error?.code === "ENOENT") throw new RunFailure("configuration-error");
  if (result.error) throw new RunFailure("request-unavailable");
  let response;
  try {
    response = JSON.parse(result.stdout.toString("utf8"));
  } catch {
    throw new RunFailure("protocol-error");
  }
  if (result.status === 0 && response?.ok === true) return response.data;
  const code = response?.error?.code;
  if (
    [
      "ACCESS_DENIED",
      "AGENT_ACCESS_REQUIRED",
      "AGENT_CREDENTIAL_REQUIRED",
      "AUTH_REQUIRED",
      "CREDENTIAL_STORE_UNAVAILABLE",
      "OPERATION_UNAVAILABLE",
    ].includes(code)
  ) {
    throw new RunFailure("access-stopped");
  }
  if (code === "USAGE" || code === "CONFIG_REQUIRED") throw new RunFailure("configuration-error");
  if (
    ["CONFLICT", "NOT_FOUND", "Common:Http404", "Common:Http409"].includes(code) &&
    action !== "capabilities" &&
    action !== "support.tickets.list"
  ) {
    throw new RunFailure("stale");
  }
  if (
    action === "support.reply.propose" &&
    ["INVALID_REQUEST", "Common:Http400", "Common:Http422", "Common:ValidationFailed"].includes(
      code
    )
  ) {
    throw new RunFailure("proposal-rejected");
  }
  if (["REQUEST_FAILED", "UPSTREAM_UNAVAILABLE"].includes(code))
    throw new RunFailure("request-unavailable");
  throw new RunFailure("protocol-error");
}

export function requireCapabilities(value) {
  if (
    !Array.isArray(value) ||
    value.length !== operations.length ||
    !operations.every((operation) => value.some((entry) => entry?.id === operation))
  ) {
    throw new RunFailure("access-stopped");
  }
}

export function lockState(stateDir) {
  const path = join(stateDir, "run.lock");
  try {
    mkdirSync(path, { mode: 0o700 });
    return () => rmdirSync(path);
  } catch (error) {
    if (error.code === "EEXIST") throw new RunFailure("overlap");
    throw new RunFailure("state-error");
  }
}

export function readState(stateDir) {
  try {
    const path = join(stateDir, "checkpoint.json");
    const info = lstatSync(path);
    if (!info.isFile() || info.size > 256 * 1024) throw new RunFailure("state-error");
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw new RunFailure("state-error");
  }
}

export function writeState(stateDir, state) {
  const temp = join(stateDir, "checkpoint-" + randomUUID() + ".tmp");
  try {
    const file = openSync(temp, "wx", 0o600);
    try {
      writeFileSync(file, JSON.stringify(state));
      fsyncSync(file);
    } finally {
      closeSync(file);
    }
    renameSync(temp, join(stateDir, "checkpoint.json"));
    if (process.platform !== "win32") {
      const directory = openSync(stateDir, "r");
      try {
        fsyncSync(directory);
      } finally {
        closeSync(directory);
      }
    }
  } catch {
    throw new RunFailure("state-error");
  } finally {
    rmSync(temp, { force: true });
  }
}

export function snapshotSource(config, revision) {
  const workspace = mkdtempSync(join(config.stateDir, "source-"));
  const path = join(workspace, "export");
  try {
    const git = (...args) =>
      run("git", ["--literal-pathspecs", "-C", config.checkout, ...args], {
        maxBuffer: 128 * 1024 * 1024,
      });
    const pin = git("rev-parse", "--verify", revision + "^{commit}");
    if (pin.status !== 0 || pin.stdout.toString("utf8").trim() !== revision) {
      throw new RunFailure("source-unavailable");
    }
    const tree = git("ls-tree", "-r", "-z", revision, "--", ...config.sourcePaths);
    if (
      tree.status !== 0 ||
      !tree.stdout.length ||
      tree.stdout
        .toString("utf8")
        .split("\0")
        .filter(Boolean)
        .some((row) => !/^100(?:644|755) blob [a-f0-9]+\t/.test(row))
    ) {
      throw new RunFailure("source-unavailable");
    }
    const archive = git("archive", "--format=tar", revision, "--", ...config.sourcePaths);
    if (archive.status !== 0) throw new RunFailure("source-unavailable");
    mkdirSync(path, { mode: 0o755 });
    chmodSync(path, 0o755);
    const extracted = run("tar", ["-xf", "-", "-C", path], { input: archive.stdout });
    if (extracted.status !== 0) throw new RunFailure("source-unavailable");
    const engine = run("docker", ["context", "inspect", "--format", "{{.Endpoints.docker.Host}}"]);
    const activeContextHost = engine.stdout?.toString("utf8").trim();
    const host = process.env.DOCKER_CONTEXT
      ? activeContextHost
      : process.env.DOCKER_HOST || activeContextHost;
    if (!/^unix:\/\/\/|^npipe:\/\/\/\/[.]\/pipe\//.test(host ?? "")) {
      throw new RunFailure("configuration-error");
    }
    return { path, cleanup: () => rmSync(workspace, { recursive: true, force: true }) };
  } catch (error) {
    rmSync(workspace, { recursive: true, force: true });
    if (error instanceof RunFailure) throw error;
    throw new RunFailure("source-unavailable");
  }
}

function sourceReference(snapshot, ref) {
  if (
    !validPath(ref?.path) ||
    !Number.isInteger(ref.line) ||
    ref.line <= 0 ||
    ref.line > 10_000_000
  ) {
    throw new RunFailure("investigator-protocol-error");
  }
  try {
    const path = realpathSync(join(snapshot.path, ref.path));
    const info = lstatSync(path);
    if (
      !inside(snapshot.path, path) ||
      !info.isFile() ||
      info.size > 2 * 1024 * 1024 ||
      ref.line > readFileSync(path, "utf8").split(/\r?\n/).length
    ) {
      throw new Error();
    }
  } catch {
    throw new RunFailure("investigator-protocol-error");
  }
  return { path: ref.path, line: ref.line };
}

export function investigate(config, snapshot, conversation, revision, now) {
  const name = "corely-investigator-" + randomUUID();
  const input = {
    sourceRevision: revision,
    locale: conversation.locale,
    truncated: conversation.truncated,
    reviewerInstructions: conversation.reviewerInstructions,
    messages: conversation.messages,
  };
  const result = run(
    "docker",
    [
      "run",
      "--pull=never",
      "--rm",
      "--name",
      name,
      "--interactive",
      "--network=none",
      "--read-only",
      "--cap-drop=ALL",
      "--security-opt=no-new-privileges",
      "--user=65532:65532",
      "--pids-limit=64",
      "--memory=512m",
      "--cpus=1",
      "--log-driver=none",
      "--mount",
      "type=bind,source=" + snapshot.path + ",target=/checkout,readonly",
      "--workdir=/checkout",
      config.image,
    ],
    { input: JSON.stringify(input), timeout: 90_000, maxBuffer: 128 * 1024 }
  );
  if (result.error || result.status !== 0) {
    // The client may have exited before the container. Delete only this run's generated name.
    run("docker", ["rm", "-f", name], { timeout: 5_000 });
    throw new RunFailure("investigator-unavailable");
  }
  let output;
  try {
    output = JSON.parse(result.stdout.toString("utf8"));
  } catch {
    throw new RunFailure("investigator-protocol-error");
  }
  const bounded = (value, limit) =>
    typeof value === "string" &&
    value.trim().length > 0 &&
    value.length <= limit &&
    !value.includes("\0");
  if (
    !bounded(output?.summary, 2000) ||
    !["LOW", "MEDIUM", "HIGH"].includes(output.confidence) ||
    !Array.isArray(output.missingFacts) ||
    output.missingFacts.length > 10 ||
    !output.missingFacts.every((value) => bounded(value, 2000)) ||
    !Array.isArray(output.sources) ||
    output.sources.length > 12
  ) {
    throw new RunFailure("investigator-protocol-error");
  }
  const evidence = {
    summary: output.summary,
    confidence: output.confidence,
    missingFacts: output.missingFacts,
    sources: output.sources.map((ref) => sourceReference(snapshot, ref)),
    sourceRevision: revision,
    investigatedAt: now().toISOString(),
  };
  if (
    output.outcome === "DRAFT" &&
    evidence.sources.length &&
    bounded(output.language, 35) &&
    /^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*$/.test(output.language) &&
    output.language !== "und" &&
    bounded(output.body, 20_000)
  ) {
    return { outcome: output.outcome, language: output.language, body: output.body, evidence };
  }
  if (output.outcome === "NEEDS_INVESTIGATION" && bounded(output.reason, 2000)) {
    return { outcome: output.outcome, reason: output.reason, evidence };
  }
  throw new RunFailure("investigator-protocol-error");
}
