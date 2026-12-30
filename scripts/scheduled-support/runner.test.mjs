import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  cpSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  rmdirSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runDaily } from "./runner.mjs";

const fixtures = fileURLToPath(new URL("./fixtures/", import.meta.url));
const runner = fileURLToPath(new URL("./runner.mjs", import.meta.url));
const shell = (program, args, cwd) =>
  execFileSync(program, args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
const git = (cwd, ...args) => shell("git", args, cwd);
const read = (path) => JSON.parse(readFileSync(path, "utf8"));
const write = (path, data) => writeFileSync(path, JSON.stringify(data), { mode: 0o600 });

test(
  "the documented synthetic CLI drill covers review results and interrupted recovery",
  {
    timeout: 90_000,
  },
  async () => {
    // Keep the drill offline. The image must already exist in the local engine.
    shell("docker", ["image", "inspect", "node:22-alpine"]);
    const image = shell("docker", [
      "build",
      "--quiet",
      "--pull=false",
      "--network=none",
      "-f",
      join(fixtures, "Dockerfile"),
      fixtures,
    ]);
    const root = mkdtempSync(join(tmpdir(), "corely-investigator-995-"));
    const previousCredential = process.env.CORELY_SYNTHETIC_995_KEYRING;
    const previousFixture = process.env.CORELY_SYNTHETIC_995_CLI;
    try {
      const checkout = join(root, "checkout");
      const source = join(checkout, "src", "schedule.mjs");
      const stateDir = join(root, "state");
      const transport = join(root, "synthetic-transport.json");
      const configPath = join(root, "coordinator.json");
      cpSync(join(fixtures, "product"), checkout, { recursive: true });
      shell(process.execPath, ["--test", join(checkout, "tests", "schedule.test.mjs")], checkout);
      git(checkout, "init", "-q");
      git(checkout, "add", "src", "tests", "docs");
      const commit = () =>
        git(
          checkout,
          "-c",
          "user.name=Corely Fixture",
          "-c",
          "user.email=fixture@example.invalid",
          "commit",
          "-qm",
          "Synthetic source"
        );
      commit();
      const revision = git(checkout, "rev-parse", "HEAD");
      writeFileSync(source, 'export const demoRoute = "/another-revision";\n');
      git(checkout, "add", "src");
      commit();
      const currentHead = git(checkout, "rev-parse", "HEAD");
      writeFileSync(join(checkout, "excluded-synthetic.txt"), "not approved for the investigator");

      write(transport, { calls: [], proposals: {}, conflicts: 0, failuresRemaining: 3 });
      process.env.CORELY_SYNTHETIC_995_KEYRING = "test-credential-must-stay-outside";
      process.env.CORELY_SYNTHETIC_995_CLI = transport;
      const config = {
        checkout,
        stateDir,
        image,
        revision,
        sourcePaths: ["src", "tests", "docs"],
        timeZone: "Pacific/Auckland",
        corelyOrigin: "https://support-fixture.example.invalid",
        cliExecutable: process.execPath,
        cliEntry: join(fixtures, "cli.mjs"),
        tenantId: "synthetic-tenant",
        workspaceId: "synthetic-workspace",
        agentId: "6c1ab5b4-cd0a-41f0-baa2-58fcb327c84d",
      };
      write(configPath, config);
      const at = (date) => () => new Date(date);
      const day = at("2026-01-03T11:30:00Z");
      const checkpoint = join(stateDir, "checkpoint.json");

      const interrupted = await runDaily(configPath, day);
      assert.deepEqual(interrupted, {
        status: "request-unavailable",
        skippedDays: 0,
        checkpointLagDays: 0,
        drafts: 0,
        needsInvestigation: 0,
        stale: 0,
        rejected: 0,
        retries: 2,
      });
      const pending = read(checkpoint);
      assert.equal(pending.day, "2026-01-04");
      const submission = pending.page.submission;
      assert.deepEqual(submission, read(transport).proposals[submission.idempotencyKey]);
      assert.equal(submission.evidence.sourceRevision, revision);
      assert.equal(submission.evidence.sources.length, 3);
      assert.equal(submission.language, "vi");

      const lock = join(stateDir, "run.lock");
      mkdirSync(lock);
      assert.equal((await runDaily(configPath, day)).status, "overlap");
      rmdirSync(lock);

      const resumed = await runDaily(configPath, at("2026-01-03T13:00:00Z"));
      assert.deepEqual(resumed, {
        status: "complete",
        skippedDays: 0,
        checkpointLagDays: 0,
        drafts: 1,
        needsInvestigation: 2,
        stale: 1,
        rejected: 0,
        retries: 2,
      });
      const finished = read(checkpoint);
      const output = read(transport);
      assert.equal(finished.day, pending.day);
      assert.equal(finished.page, null);
      assert.equal(finished.runId, pending.runId);
      assert.equal(new Set(output.calls.map(({ runId }) => runId)).size, 1);
      assert.equal(
        output.calls.filter(({ action }) => action === "operations run support.tickets.list")
          .length,
        2
      );
      assert.equal(
        output.calls.filter(({ action }) => action === "operations run support.tickets.read")
          .length,
        4
      );
      assert.equal(Object.keys(output.proposals).length, 3);
      assert.equal(output.conflicts, 1);
      assert.equal(
        Object.values(output.proposals).filter(({ outcome }) => outcome === "NEEDS_INVESTIGATION")
          .length,
        2
      );
      assert.ok(
        Object.values(output.proposals)
          .filter(({ outcome }) => outcome === "NEEDS_INVESTIGATION")
          .every(({ reason }) => reason.includes("Avoid requesting sensitive values."))
      );
      assert.equal(git(checkout, "rev-parse", "HEAD"), currentHead);
      assert.equal(git(checkout, "status", "--short"), "?? excluded-synthetic.txt");

      assert.equal((await runDaily(configPath, day)).status, "already-complete");
      assert.equal(read(transport).calls.length, output.calls.length);
      write(transport, { ...output, revoke: true });
      const revoked = await runDaily(configPath, at("2026-01-06T11:30:00Z"));
      assert.deepEqual(revoked, {
        status: "access-stopped",
        skippedDays: 2,
        checkpointLagDays: 0,
        drafts: 0,
        needsInvestigation: 0,
        stale: 0,
        rejected: 0,
        retries: 0,
      });
      assert.equal(read(transport).calls.at(-1).action, "capabilities list");
      assert.notEqual(read(checkpoint).runId, pending.runId);

      // A definitive rejection on a later page must leave subsequent work reachable.
      // An older private checkpoint also remains usable after adding the rejected counter.
      const legacyDir = join(root, "legacy-state");
      mkdirSync(legacyDir);
      delete pending.counts.rejected;
      write(join(legacyDir, "checkpoint.json"), pending);
      write(transport, {
        ...output,
        proposals: { [submission.idempotencyKey]: submission },
        rejectProposal: true,
      });
      write(configPath, { ...config, stateDir: legacyDir });
      const afterRejection = await runDaily(configPath, day);
      assert.equal(afterRejection.status, "complete");
      assert.equal(afterRejection.rejected, 1);
      assert.equal(afterRejection.drafts, 1);
      assert.equal(afterRejection.needsInvestigation, 1);
      assert.equal(afterRejection.stale, 1);

      // The real coordinator entry point also drives the isolated CLI and emits counts only.
      write(transport, { ...read(transport), revoke: false, empty: true });
      write(configPath, { ...config, stateDir: join(root, "entry-state") });
      const entry = JSON.parse(shell(process.execPath, [runner, configPath], root));
      assert.deepEqual(entry, {
        status: "complete",
        skippedDays: 0,
        checkpointLagDays: 0,
        drafts: 0,
        needsInvestigation: 0,
        stale: 0,
        rejected: 0,
        retries: 0,
      });
      write(configPath, { ...config, checkout: join(root, "missing-checkout") });
      assert.equal((await runDaily(configPath, day)).status, "source-unavailable");
    } finally {
      if (previousFixture === undefined) delete process.env.CORELY_SYNTHETIC_995_CLI;
      else process.env.CORELY_SYNTHETIC_995_CLI = previousFixture;
      if (previousCredential === undefined) delete process.env.CORELY_SYNTHETIC_995_KEYRING;
      else process.env.CORELY_SYNTHETIC_995_KEYRING = previousCredential;
      rmSync(root, { force: true, recursive: true });
    }
  }
);
