import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import dotenv from "dotenv";
import { type Args, DEFAULT_EMAIL, DEFAULT_PASSWORD } from "./fixtures";

function findRepoRoot(start: string): string | null {
  let current = start;

  while (true) {
    if (fs.existsSync(path.join(current, "pnpm-workspace.yaml"))) {
      return current;
    }

    const parent = path.dirname(current);
    if (parent === current) {
      return null;
    }
    current = parent;
  }
}

export function parseArgs(argv: string[]): Args {
  const parsed: Args = {};

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];

    if (token === "--env-file") {
      parsed.envFile = argv[index + 1];
      index += 1;
      continue;
    }

    if (token === "--email") {
      parsed.email = argv[index + 1];
      index += 1;
      continue;
    }

    if (token === "--password") {
      parsed.password = argv[index + 1];
      index += 1;
      continue;
    }

    throw new Error(`Unknown argument: ${token}`);
  }

  return parsed;
}

export function loadEnvFile(args: Args): void {
  const repoRoot = findRepoRoot(process.cwd());

  if (args.envFile) {
    const resolved = path.isAbsolute(args.envFile)
      ? args.envFile
      : path.resolve(repoRoot ?? process.cwd(), args.envFile);
    dotenv.config({ path: resolved });
    return;
  }

  if (repoRoot) {
    dotenv.config({ path: path.join(repoRoot, ".env") });
    return;
  }

  dotenv.config();
}

export function getDemoCredentials(args: Args) {
  return {
    ownerEmail:
      args.email?.trim() || process.env.CORELY_RESTAURANT_DEMO_EMAIL?.trim() || DEFAULT_EMAIL,
    sharedPassword:
      args.password?.trim() ||
      process.env.CORELY_RESTAURANT_DEMO_PASSWORD?.trim() ||
      DEFAULT_PASSWORD,
  };
}

export function getNow(): Date {
  return new Date();
}
