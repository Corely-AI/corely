import { readFile, stat } from "node:fs/promises";
import { CliError } from "./errors";

const dataMaxBytes = 8 * 1024 * 1024;

function usage(message: string): never {
  throw new CliError("USAGE", message);
}

async function readStdin() {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    size += buffer.length;
    if (size > dataMaxBytes) {
      return usage(`--data must be at most ${dataMaxBytes} bytes.`);
    }
    chunks.push(buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function readDataFile(path: string) {
  try {
    const info = await stat(path);
    if (info.isFile() && info.size > 0 && info.size <= dataMaxBytes) {
      return (await readFile(path)).toString("utf8");
    }
  } catch {
    // Report unreadable files and non-files the same way.
  }
  return usage(`Use a readable, nonempty JSON file of at most ${dataMaxBytes} bytes.`);
}

/** `--data -` reads stdin, `--data @file` reads a file, anything else is inline JSON. */
export async function readCommandData(value: string): Promise<Record<string, unknown>> {
  const text =
    value === "-"
      ? await readStdin()
      : value.startsWith("@")
        ? await readDataFile(value.slice(1))
        : value;
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return usage("--data must be valid JSON.");
  }
  if (!isPlainObject(data)) {
    return usage("--data must be a JSON object.");
  }
  return data;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
