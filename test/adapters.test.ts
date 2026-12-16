import assert from "node:assert/strict";
import test from "node:test";
import { JavaAdapter } from "../src/adapters/java.js";
import { JavaScriptAdapter } from "../src/adapters/javascript.js";
import type { TestCase } from "../src/types.js";
import { makeConfig } from "./helpers.js";

const cases: TestCase[] = [{
  name: "list pets anonymous",
  operationId: "listPets",
  path: "/pets?limit=1",
  method: "GET",
  auth: "anonymous",
  tier: "smoke",
  expectedStatus: 200
}];

test("language adapters generate bounded, allowlisted, read-only test code", () => {
  const config = makeConfig();
  const javascript = new JavaScriptAdapter().generate(cases, config)[0].contents;
  const java = new JavaAdapter().generate(cases, config)[0].contents;
  for (const source of [javascript, java]) {
    assert.match(source, /127\.0\.0\.1/);
    assert.match(source, /GET/);
    assert.match(source, /MAX_REQUESTS|maxRequests/);
    assert.match(source, /allowlist|ALLOWLIST|allowlisted/i);
    assert.match(source, /Redirect\.NEVER|redirect: "manual"/);
    assert.match(source, /API_TEST_LIVE_CONFIRM/);
  }
});

test("Java adapter escapes operation-controlled text before writing Java source", () => {
  const source = new JavaAdapter().generate([{
    ...cases[0],
    name: "unsafe\"name\nnext"
  }], makeConfig())[0].contents;
  assert.ok(source.includes('"unsafe\\"name\\nnext"'));
});
