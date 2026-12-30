import { Resolver } from "node:dns/promises";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

const domain = "corely.one";
const dmarcName = `_dmarc.${domain}`;
const selectorPattern = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const dkimNamePattern = /^[a-z0-9-]+\._domainkey\.corely\.one$/;

const normalizeHost = (name) => name.toLowerCase().replace(/\.$/, "");
const sortedUnique = (values) => [...new Set(values)].sort();
const txtValues = (records) => records.map((chunks) => chunks.join(""));

async function optionalLookup(query) {
  try {
    return await query();
  } catch (error) {
    if (error.code === "ENOTFOUND" || error.code === "ENODATA") {
      return [];
    }
    throw error;
  }
}

export async function captureRootMailDns(resolver, selectors) {
  const normalized = sortedUnique(selectors.map((selector) => selector.toLowerCase()));
  if (!normalized.length || normalized.some((selector) => !selectorPattern.test(selector))) {
    throw new Error("Provide the existing root DKIM selectors as DNS labels.");
  }
  const queries = [
    [
      "MX",
      resolver
        .resolveMx(domain)
        .then((entries) =>
          entries.map(({ priority, exchange }) => `${priority} ${normalizeHost(exchange)}`)
        ),
    ],
    [
      "SPF",
      resolver
        .resolveTxt(domain)
        .then((entries) => txtValues(entries).filter((value) => /^v=spf1(?:\s|$)/i.test(value))),
    ],
    [
      "DMARC",
      resolver
        .resolveTxt(dmarcName)
        .then((entries) =>
          txtValues(entries).filter((value) => /^v=dmarc1(?:;|\s|$)/i.test(value))
        ),
    ],
    ...normalized.map((selector) => {
      const owner = `${selector}._domainkey.${domain}`;
      return [
        owner,
        Promise.all([
          optionalLookup(() => resolver.resolveCname(owner)),
          optionalLookup(() => resolver.resolveTxt(owner)),
        ]).then(([aliases, records]) => [
          ...aliases.map((alias) => `CNAME ${normalizeHost(alias)}`),
          ...txtValues(records).map((value) => `TXT ${value}`),
        ]),
      ];
    }),
  ];
  const entries = await Promise.all(queries.map(async ([name, values]) => [name, await values]));
  const snapshot = { domain, records: Object.fromEntries(entries) };
  normalizedRecords(snapshot);
  return snapshot;
}

function normalizedRecords(snapshot) {
  if (snapshot?.domain !== domain || !snapshot.records || Array.isArray(snapshot.records)) {
    throw new Error("Expected a root-mail snapshot for corely.one.");
  }
  const required = new Set(["MX", "SPF", "DMARC"]);
  const records = new Map();
  for (const [name, values] of Object.entries(snapshot.records)) {
    if (!required.delete(name) && !dkimNamePattern.test(name)) {
      throw new Error("Unexpected DNS record label in root-mail snapshot.");
    }
    if (
      !Array.isArray(values) ||
      !values.length ||
      values.some((value) => typeof value !== "string" || !value.trim())
    ) {
      throw new Error(`Missing or invalid DNS evidence for ${name}.`);
    }
    records.set(name, sortedUnique(values));
  }
  if (required.size || ![...records.keys()].some((name) => dkimNamePattern.test(name))) {
    throw new Error("Incomplete MX, SPF, DKIM or DMARC evidence.");
  }
  return records;
}

export function compareRootMailDns(before, after) {
  const baseline = normalizedRecords(before);
  const current = normalizedRecords(after);
  return sortedUnique([...baseline.keys(), ...current.keys()]).filter(
    (name) => JSON.stringify(baseline.get(name)) !== JSON.stringify(current.get(name))
  );
}

async function main([command, ...args]) {
  if (command === "capture" && args.length) {
    const snapshot = await captureRootMailDns(new Resolver(), args);
    console.log(JSON.stringify(snapshot, null, 2));
    return;
  }
  if (command === "compare" && args.length === 2) {
    const [before, after] = await Promise.all(
      args.map(async (path) => JSON.parse(await readFile(path, "utf8")))
    );
    const changes = compareRootMailDns(before, after);
    if (changes.length) {
      console.error(`Root mail DNS differs for ${changes.join(", ")}`);
      process.exitCode = 1;
    } else {
      console.log("The captured root mail DNS records match.");
    }
    return;
  }
  throw new Error("Use capture <dkim-selector...> or compare <before.json> <after.json>.");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(`DNS check failed (${error.code ?? error.name})`);
    if (!error.code) {
      console.error(error.message);
    }
    process.exitCode = 2;
  });
}
