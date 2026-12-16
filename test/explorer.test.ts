import assert from "node:assert/strict";
import test from "node:test";
import { parseOpenApi } from "../src/contract.js";
import { findMissingRequiredParameterValues, planExploration } from "../src/explorer.js";
import { makeConfig } from "./helpers.js";

const api = parseOpenApi({
  openapi: "3.0.3",
  paths: {
    "/pets": {
      get: {
        operationId: "listPets",
        summary: "List pets",
        parameters: [{
          name: "limit", in: "query", required: false,
          schema: { type: "integer", minimum: 1, maximum: 50 }
        }],
        responses: { "200": {} }
      },
      post: {
        operationId: "createPet", summary: "Create pet",
        responses: { "201": {} }
      }
    },
    "/pets/{petId}": {
      get: {
        operationId: "getPet",
        summary: "Get pet",
        parameters: [{
          name: "petId", in: "path", required: true,
          schema: { type: "string" }
        }],
        responses: { "200": {} }
      }
    },
    "/tokens": {
      get: { operationId: "generateToken", summary: "Generate token", responses: { "200": {} } }
    }
  }
});

test("exploration is read-only, bounded, and uses configured boundary and auth cases", () => {
  const config = makeConfig({
    exploration: {
      maxCases: 10,
      authCases: [{
        path: "/pets",
        tokenEnv: "API_TEST_TOKEN",
        anonymousExpectedStatus: 401,
        authenticatedExpectedStatus: 200
      }],
      parameterValues: {
        listPets: { limit: [{ value: "1" }, { value: "50" }, { value: "51", expectedStatus: 400 }] },
        getPet: { petId: [{ value: "demo-pet" }] }
      }
    },
    classification: { smokeOperationIds: ["listPets"] },
    ai: { tokenSensitiveOperationIds: ["generateToken"], allowLiveTokens: false }
  });
  const cases = planExploration(api.operations, config);
  assert.ok(cases.every((item) => item.method === "GET"));
  assert.ok(cases.some((item) => item.path === "/pets?limit=1"));
  assert.ok(cases.some((item) => item.path === "/pets?limit=51" && item.expectedStatus === 400));
  assert.ok(cases.some((item) => item.auth === "anonymous" && item.expectedStatus === 401));
  assert.ok(cases.some((item) => item.auth === "bearer" && item.tokenEnv === "API_TEST_TOKEN" && item.expectedStatus === 200));
  assert.ok(cases.every((item) => item.operationId !== "generateToken"));
  assert.ok(cases.every((item) => item.operationId !== "createPet"));
  assert.ok(cases.filter((item) => item.operationId === "listPets").every((item) => item.tier === "smoke"));
});

test("required path parameters without safe examples are reported and skipped", () => {
  const config = makeConfig();
  assert.deepEqual(findMissingRequiredParameterValues(api.operations, config), [
    { operationId: "getPet", parameterName: "petId" }
  ]);
  assert.ok(planExploration(api.operations, config).every((item) => item.operationId !== "getPet"));
});
