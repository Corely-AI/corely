/**
 * Read-only live Clockify proof for Corely Time (#340).
 *
 * Reads users and time entries with the production client and domain mapping, entirely in
 * memory, and prints aggregate counts. It never writes to Clockify, never touches the Corely
 * database, and never prints the API key, names, emails or descriptions.
 *
 *   CLOCKIFY_API_KEY=... CLOCKIFY_WORKSPACE_ID=... [CLOCKIFY_REGION=euc1] \
 *   [CLOCKIFY_MONTH=2026-11] [CLOCKIFY_TIME_ZONE=Europe/Berlin] [CLOCKIFY_MAX_USERS=5] \
 *   pnpm --filter @corely/api time:clockify-proof
 */
import { ClockifyHttpClient } from "../modules/time/infrastructure/clockify/clockify-http.client";
import {
  proofInputFromEnv,
  runClockifyProof,
} from "../modules/time/infrastructure/clockify/clockify-proof";

async function main() {
  const input = proofInputFromEnv(process.env);
  const report = await runClockifyProof(new ClockifyHttpClient(), input);
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  process.exitCode = report.status === "completed" ? 0 : 1;
}

main().catch((error: unknown) => {
  process.stderr.write(
    `Clockify proof failed: ${error instanceof Error ? error.message : "unknown error"}\n`
  );
  process.exitCode = 1;
});
