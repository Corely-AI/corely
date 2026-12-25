// node --experimental-strip-types --test apps/landing/scripts/account-links.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { accountUrl, trackAccountClick } from "../src/modules/home/account-links.ts";

for (const src of ["header", "hero", "coach", "team_size", "closing", "footer"]) {
  test(`entry URL and click intent for ${src}`, () => {
    const target = new EventTarget();
    const clicks = [];
    for (const name of ["signup_click", "signin_click"]) {
      target.addEventListener(name, (event) => clicks.push([event.type, event.detail.src]));
    }
    const href = accountUrl("signup", src, "pt-PT");
    assert.equal(href, `https://app.corely.one/auth/signup?src=${src}&lang=pt-PT`);
    assert.equal(
      accountUrl("signin", src, "pt-PT"),
      `https://app.corely.one/?src=${src}&lang=pt-PT`
    );
    assert.deepEqual(clicks, []);
    trackAccountClick({ href, dataset: { account: "signup" } }, target);
    assert.deepEqual(clicks, [["signup_click", src]]);
    if (src === "header" || src === "footer") {
      trackAccountClick({ href, dataset: { account: "signin" } }, target);
      assert.deepEqual(clicks, [
        ["signup_click", src],
        ["signin_click", src],
      ]);
    }
  });
}
