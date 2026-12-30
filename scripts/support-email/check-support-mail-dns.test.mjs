import assert from "node:assert/strict";
import { test } from "node:test";
import { captureRootMailDns, compareRootMailDns } from "./check-support-mail-dns.mjs";

const dkimOwner = "pilot._domainkey.corely.one";
const root = {
  domain: "corely.one",
  records: {
    MX: ["10 mx1.example.test", "20 mx2.example.test"],
    SPF: ["v=spf1 -all"],
    DMARC: ["v=DMARC1; p=reject"],
    [dkimOwner]: ["TXT v=DKIM1; p=fixture"],
  },
};

function missingRecord() {
  return Object.assign(new Error("No records"), { code: "ENODATA" });
}

test("collects and normalizes only the root mail records with a fixture resolver", async () => {
  const queried = [];
  const resolver = {
    async resolveMx(name) {
      queried.push(name);
      return [
        { priority: 10, exchange: "MX1.Example.Test." },
        { priority: 20, exchange: "mx2.example.test" },
      ];
    },
    async resolveTxt(name) {
      queried.push(name);
      return {
        "corely.one": [["site-verification=fixture"], ["v=spf1 ", "-all"]],
        "_dmarc.corely.one": [["v=DMARC1; p=reject"]],
        [dkimOwner]: [["v=DKIM1; ", "p=fixture"]],
      }[name];
    },
    async resolveCname(name) {
      queried.push(name);
      throw missingRecord();
    },
  };
  assert.deepEqual(await captureRootMailDns(resolver, ["PILOT", "pilot"]), root);
  assert.deepEqual(queried.sort(), [
    "_dmarc.corely.one",
    "corely.one",
    "corely.one",
    dkimOwner,
    dkimOwner,
  ]);
});

test("ignores RRset order and distinguishes changed records from missing capture", () => {
  const reordered = structuredClone(root);
  reordered.records.MX.reverse();
  assert.deepEqual(compareRootMailDns(root, reordered), []);
  reordered.records.SPF = ["v=spf1 ~all"];
  reordered.records[dkimOwner] = ["CNAME updated.example.test"];
  assert.deepEqual(compareRootMailDns(root, reordered), ["SPF", dkimOwner]);
  delete reordered.records.DMARC;
  assert.throws(() => compareRootMailDns(root, reordered), /Incomplete/);
});

test("does not turn a resolver failure into an empty or successful snapshot", async () => {
  const resolver = {
    async resolveMx() {
      return [{ priority: 10, exchange: "mx1.example.test" }];
    },
    async resolveTxt() {
      throw Object.assign(new Error("Resolver unavailable"), { code: "ETIMEOUT" });
    },
    async resolveCname() {
      throw missingRecord();
    },
  };
  await assert.rejects(captureRootMailDns(resolver, ["pilot"]), { code: "ETIMEOUT" });
  await assert.rejects(captureRootMailDns(resolver, ["pilot.other"]), /DNS labels/);
});
