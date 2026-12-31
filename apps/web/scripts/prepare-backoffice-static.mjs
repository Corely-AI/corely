import { cp, mkdir, rename, rm, stat } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const dist = new URL("../dist/", import.meta.url);
const target = new URL("../public/_backoffice/", import.meta.url);
const staging = new URL("../.next-backoffice-static/", import.meta.url);
const required = ["index.html", "openbuk.html", "sign/receive.html", "assets"];

if (process.argv.includes("--clean")) {
  await rm(target, { recursive: true, force: true });
  process.exit(0);
}

for (const name of required) {
  await stat(new URL(name, dist));
}

await rm(staging, { recursive: true, force: true });
await mkdir(new URL("sign/", staging), { recursive: true });
for (const name of required) {
  await cp(new URL(name, dist), new URL(name, staging), { recursive: true });
}
await rm(target, { recursive: true, force: true });
await rename(fileURLToPath(staging), fileURLToPath(target));
