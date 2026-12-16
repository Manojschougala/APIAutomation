import assert from "node:assert/strict";
import test from "node:test";
import { executeCases, validateRequestTarget } from "../src/runner.js";
import type { ApiOperation, TestCase } from "../src/types.js";
import { makeConfig } from "./helpers.js";

const apiCase: TestCase = {
  name: "list pets anonymous",
  operationId: "listPets",
  path: "/pets",
  method: "GET",
  auth: "anonymous",
  tier: "smoke",
  expectedStatus: 200
};

const operations: ApiOperation[] = [{
  operationId: "listPets",
  path: "/pets",
  method: "GET",
  summary: "List pets",
  parameters: [],
  expectedStatus: 200
}];

test("request target validation prevents host changes and unsafe paths", () => {
  assert.throws(() => validateRequestTarget("https://api.example.com", ["api.example.com"], "production", "/pets"), /restricted/);
  assert.throws(() => validateRequestTarget("https://api.example.com", ["api.example.com"], "test", "//evil.example/pets"), /relative API path/);
  assert.throws(() => validateRequestTarget("https://api.example.com", ["other.example.com"], "test", "/pets"), /not allowlisted/);
  assert.throws(() => validateRequestTarget("https://api.example.com", ["api.example.com"], "test", `/${"a".repeat(2050)}`), /safe length/);
  assert.equal(validateRequestTarget("https://api.example.com", ["api.example.com"], "test", "/pets").origin, "https://api.example.com");
});

test("live execution requires opt-in and uses the configured safe request", async () => {
  const fetchCalls: Array<{ url: string; init?: RequestInit }> = [];
  const fetcher: typeof fetch = async (input, init) => {
    fetchCalls.push({ url: String(input), init });
    return new Response(null, { status: 200 });
  };
  await assert.rejects(() => executeCases([apiCase], makeConfig(), operations, fetcher), /disabled/);
  const config = makeConfig({ target: { ...makeConfig().target, allowLiveExecution: true } });
  const results = await executeCases([apiCase], config, operations, fetcher);
  assert.equal(results[0].status, "passed");
  assert.equal(fetchCalls.length, 1);
  assert.equal(fetchCalls[0].init?.method, "GET");
  assert.equal(fetchCalls[0].init?.redirect, "manual");
});

test("live execution refuses cases outside the supplied contract", async () => {
  const config = makeConfig({ target: { ...makeConfig().target, allowLiveExecution: true } });
  await assert.rejects(() => executeCases([{
    ...apiCase,
    path: "/unlisted"
  }], config, operations, async () => new Response(null, { status: 200 })), /not an operation/);
});

test("live execution matches path parameters and blocks token-sensitive cases by default", async () => {
  const config = makeConfig({
    target: { ...makeConfig().target, allowLiveExecution: true },
    ai: { tokenSensitiveOperationIds: ["generateToken"], allowLiveTokens: false }
  });
  const pathOperation: ApiOperation = {
    ...operations[0],
    operationId: "getPet",
    path: "/pets/{petId}"
  };
  const pathCase: TestCase = {
    ...apiCase,
    operationId: "getPet",
    path: "/pets/demo-pet"
  };
  const response = await executeCases([pathCase], config, [pathOperation], async () => new Response(null, { status: 200 }));
  assert.equal(response[0].status, "passed");

  const sensitiveCase: TestCase = { ...apiCase, operationId: "generateToken" };
  const sensitiveOperation: ApiOperation = { ...operations[0], operationId: "generateToken" };
  await assert.rejects(() => executeCases(
    [sensitiveCase],
    config,
    [sensitiveOperation],
    async () => new Response(null, { status: 200 })
  ), /token-sensitive/);
});
