import test from "node:test";
import assert from "node:assert/strict";

const cases = [
  {
    "name": "listPets anonymous",
    "operationId": "listPets",
    "path": "/pets",
    "method": "GET",
    "auth": "anonymous",
    "tier": "smoke",
    "expectedStatus": 200
  },
  {
    "name": "listPets limit=1 anonymous",
    "operationId": "listPets",
    "path": "/pets?limit=1",
    "method": "GET",
    "auth": "anonymous",
    "tier": "smoke",
    "expectedStatus": 200
  },
  {
    "name": "listPets limit=50 anonymous",
    "operationId": "listPets",
    "path": "/pets?limit=50",
    "method": "GET",
    "auth": "anonymous",
    "tier": "smoke",
    "expectedStatus": 200
  },
  {
    "name": "listPets limit=51 anonymous",
    "operationId": "listPets",
    "path": "/pets?limit=51",
    "method": "GET",
    "auth": "anonymous",
    "tier": "smoke",
    "expectedStatus": 400
  },
  {
    "name": "getPet anonymous",
    "operationId": "getPet",
    "path": "/pets/demo-pet",
    "method": "GET",
    "auth": "anonymous",
    "tier": "regression",
    "expectedStatus": 200
  }
];
const normalizeHost = (host) => host.toLowerCase().replace(/^\[|\]$/g, "");
const allowedHosts = new Set(["127.0.0.1"].map(normalizeHost));
const allowedEnvironments = new Set(["local","test","staging"]);
const defaultBaseUrl = "http://127.0.0.1:8080";
const defaultEnvironment = "local";
const defaultOrigin = new URL(defaultBaseUrl).origin;
const liveExecutionEnabled = false;
const maxRequests = 20;
const intervalMs = 6000;
const timeoutMs = 3000;

test("generated authorized read-only API cases", async (t) => {
  assert.ok(liveExecutionEnabled && process.env.API_TEST_LIVE_CONFIRM === "YES",
    "live tests require target.allowLiveExecution=true and API_TEST_LIVE_CONFIRM=YES");
  assert.ok(cases.length <= maxRequests, "case count exceeds the configured request cap");
  const environment = process.env.API_ENVIRONMENT || defaultEnvironment;
  assert.ok(allowedEnvironments.has(environment), "environment must be local, test, or staging");
  assert.equal(environment, defaultEnvironment, "environment must match the generated target");
  const base = new URL(process.env.API_BASE_URL || defaultBaseUrl);
  assert.equal(base.origin, defaultOrigin, "target origin must match the generated configuration");
  assert.ok(!base.username && !base.password && !base.search && !base.hash, "target URL contains forbidden components");
  assert.ok(allowedHosts.has(normalizeHost(base.hostname)), "target host is not allowlisted");
  assert.ok(base.protocol === "https:" || (environment === "local" && base.protocol === "http:" &&
    ["localhost", "127.0.0.1", "::1"].includes(normalizeHost(base.hostname))), "target must use HTTPS except local loopback");

  for (let index = 0; index < cases.length; index += 1) {
    const apiCase = cases[index];
    await t.test(apiCase.name, async () => {
      if (index > 0) await new Promise((resolve) => setTimeout(resolve, intervalMs));
      assert.ok(["GET", "HEAD", "OPTIONS"].includes(apiCase.method), "only read-only methods are allowed");
      assert.ok(apiCase.path.startsWith("/") && !apiCase.path.startsWith("//"), "unsafe API path");
      const url = new URL(apiCase.path, base);
      assert.equal(url.origin, base.origin, "request must remain on the configured origin");
      assert.ok(allowedHosts.has(normalizeHost(url.hostname)), "request host is not allowlisted");
      const headers = {};
      if (apiCase.auth === "bearer") {
        const token = process.env[apiCase.tokenEnv];
        assert.ok(token, "required bearer-token environment variable is missing");
        headers.Authorization = `Bearer ${token}`;
      }
      const response = await fetch(url, {
        method: apiCase.method,
        headers,
        redirect: "manual",
        signal: AbortSignal.timeout(timeoutMs)
      });
      assert.equal(response.status, apiCase.expectedStatus);
    });
  }
});
