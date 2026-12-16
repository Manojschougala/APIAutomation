import type { ExecutionResult, PipelineConfig, TestCase } from "./types.js";
import type { ApiOperation } from "./types.js";
import { validateConfig } from "./config.js";

const allowedEnvironments = new Set(["local", "test", "staging"]);

function normalizeHost(host: string): string {
  return host.toLowerCase().replace(/^\[|\]$/g, "");
}

export function validateRequestTarget(
  baseUrl: string,
  allowedHosts: string[],
  environment: string,
  requestPath: string
): URL {
  if (!allowedEnvironments.has(environment)) {
    throw new Error("Requests are restricted to local, test, or staging environments.");
  }
  const base = new URL(baseUrl);
  if (base.username || base.password || base.search || base.hash) {
    throw new Error("Target URL cannot contain credentials, query parameters, or a fragment.");
  }
  const loopback = new Set(["localhost", "127.0.0.1", "::1"]);
  const hostname = normalizeHost(base.hostname);
  if (environment === "local" && !loopback.has(hostname)) {
    throw new Error("Local targets must use localhost or a loopback address.");
  }
  if (base.protocol !== "https:" &&
      !(environment === "local" && base.protocol === "http:" && loopback.has(hostname))) {
    throw new Error("Targets must use HTTPS except for local loopback HTTP.");
  }
  if (allowedHosts.some((host) => host === "*" || host.includes("*"))) {
    throw new Error("Wildcard hosts are not allowed.");
  }
  if (!allowedHosts.map(normalizeHost).includes(hostname)) {
    throw new Error(`Target host '${base.hostname}' is not allowlisted.`);
  }
  if (!requestPath.startsWith("/") || requestPath.startsWith("//")) {
    throw new Error("Request path must be a relative API path beginning with one slash.");
  }
  if (requestPath.length > 2048 || /[\u0000-\u001f\u007f]/.test(requestPath)) {
    throw new Error("Request path exceeds the safe length or contains control characters.");
  }
  const target = new URL(requestPath, base);
  if (target.origin !== base.origin || !allowedHosts.map(normalizeHost).includes(normalizeHost(target.hostname))) {
    throw new Error("Request path attempted to leave the configured target origin.");
  }
  return target;
}

export async function executeCases(
  cases: TestCase[],
  config: PipelineConfig,
  documentedOperations: ApiOperation[],
  fetcher: typeof fetch = fetch
): Promise<ExecutionResult[]> {
  validateConfig(config);
  if (!config.target.allowLiveExecution) {
    throw new Error("Live execution is disabled. Set target.allowLiveExecution and pass --execute to opt in.");
  }
  if (cases.length > config.target.maxRequests) {
    throw new Error("Planned cases exceed the configured maxRequests limit.");
  }
  const results: ExecutionResult[] = [];
  const minimumIntervalMs = Math.ceil(60000 / config.target.requestsPerMinute);

  for (let index = 0; index < cases.length; index += 1) {
    const testCase = cases[index];
    if (testCase.method !== "GET" && testCase.method !== "HEAD" && testCase.method !== "OPTIONS") {
      throw new Error(`Refusing non-read-only method ${testCase.method}.`);
    }
    if (config.ai.tokenSensitiveOperationIds.includes(testCase.operationId) &&
        !config.ai.allowLiveTokens) {
      throw new Error(`Refusing token-sensitive operation '${testCase.operationId}' without ai.allowLiveTokens.`);
    }
    const operation = documentedOperations.find((candidate) =>
      candidate.operationId === testCase.operationId &&
      candidate.method === testCase.method &&
      matchesOperationPath(candidate.path, testCase.path)
    );
    if (!operation) {
      throw new Error(`Refusing test case '${testCase.name}' because it is not an operation in the supplied OpenAPI contract.`);
    }
    const url = validateRequestTarget(
      config.target.baseUrl,
      config.target.allowedHosts,
      config.target.environment,
      testCase.path
    );
    if (index > 0) await new Promise((resolve) => setTimeout(resolve, minimumIntervalMs));
    const headers: Record<string, string> = {};
    if (testCase.auth === "bearer") {
      const token = testCase.tokenEnv ? process.env[testCase.tokenEnv] : undefined;
      if (!token) throw new Error(`Authenticated case '${testCase.name}' requires environment variable ${testCase.tokenEnv}.`);
      headers.Authorization = `Bearer ${token}`;
    }
    const started = Date.now();
    try {
      const response = await fetcher(url, {
        method: testCase.method,
        headers,
        redirect: "manual",
        signal: AbortSignal.timeout(config.target.timeoutMs)
      });
      const durationMs = Date.now() - started;
      results.push({
        name: testCase.name,
        status: response.status === testCase.expectedStatus ? "passed" : "failed",
        httpStatus: response.status,
        durationMs,
        ...(response.status !== testCase.expectedStatus
          ? { error: `Expected HTTP ${testCase.expectedStatus}, received ${response.status}.` }
          : {})
      });
    } catch (error) {
      results.push({
        name: testCase.name,
        status: "failed",
        durationMs: Date.now() - started,
        error: error instanceof Error ? error.message : "Request failed."
      });
    }
  }
  return results;
}

function matchesOperationPath(operationPath: string, requestPath: string): boolean {
  const actualPath = new URL(requestPath, "https://route-check.invalid").pathname;
  const pattern = operationPath
    .split(/(\{[^/{}]+\})/g)
    .map((segment) => segment.startsWith("{") && segment.endsWith("}")
      ? "[^/]+"
      : segment.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("");
  return new RegExp(`^${pattern}$`).test(actualPath);
}
