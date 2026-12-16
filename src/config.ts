import { readFile } from "node:fs/promises";
import path from "node:path";
import type { Environment, PipelineConfig } from "./types.js";

const environments: Environment[] = ["local", "test", "staging"];
const safeHosts = new Set(["localhost", "127.0.0.1", "::1"]);
const tokenVariablePattern = /^[A-Z_][A-Z0-9_]*$/;

function normalizeHost(host: string): string {
  return host.toLowerCase().replace(/^\[|\]$/g, "");
}

export interface LoadedConfig {
  config: PipelineConfig;
  configDirectory: string;
  resolveFile(file: string): string;
}

export function validateConfig(config: PipelineConfig): void {
  if (typeof config.target.allowLiveExecution !== "boolean" ||
      typeof config.ai.allowLiveTokens !== "boolean") {
    throw new Error("target.allowLiveExecution and ai.allowLiveTokens must be explicit booleans.");
  }
  if (!config.target.name.trim()) throw new Error("Target name must not be empty.");
  if (!environments.includes(config.target.environment)) {
    throw new Error("Target environment must be local, test, or staging.");
  }
  if (config.target.allowedHosts.length === 0) {
    throw new Error("At least one exact allowed host is required.");
  }
  const allowedHosts = config.target.allowedHosts.map(normalizeHost);
  if (allowedHosts.some((host) => host === "*" || host.includes("*"))) {
    throw new Error("Wildcard hosts are not allowed.");
  }

  const baseUrl = new URL(config.target.baseUrl);
  if (baseUrl.username || baseUrl.password || baseUrl.search || baseUrl.hash) {
    throw new Error("Target baseUrl cannot contain credentials, query parameters, or a fragment.");
  }
  const hostname = normalizeHost(baseUrl.hostname);
  if (!allowedHosts.includes(hostname)) {
    throw new Error(`Target host '${baseUrl.hostname}' is not in allowedHosts.`);
  }
  if (config.target.environment === "local" && !safeHosts.has(hostname)) {
    throw new Error("Local targets must use localhost or a loopback address.");
  }
  if (baseUrl.protocol !== "https:" &&
      !(config.target.environment === "local" && baseUrl.protocol === "http:" && safeHosts.has(hostname))) {
    throw new Error("Targets must use HTTPS except for local loopback HTTP.");
  }
  if (!Number.isInteger(config.target.maxRequests) || config.target.maxRequests < 1 || config.target.maxRequests > 50) {
    throw new Error("maxRequests must be an integer from 1 to 50.");
  }
  if (!Number.isInteger(config.target.requestsPerMinute) ||
      config.target.requestsPerMinute < 1 || config.target.requestsPerMinute > 30) {
    throw new Error("requestsPerMinute must be an integer from 1 to 30.");
  }
  if (!Number.isInteger(config.target.timeoutMs) || config.target.timeoutMs < 100 || config.target.timeoutMs > 10000) {
    throw new Error("timeoutMs must be an integer from 100 to 10000.");
  }
  if (!Number.isInteger(config.exploration.maxCases) ||
      config.exploration.maxCases < 1 || config.exploration.maxCases > config.target.maxRequests) {
    throw new Error("exploration.maxCases must be between 1 and target.maxRequests.");
  }
  if (!Number.isInteger(config.contract.staleAfterDays) || config.contract.staleAfterDays < 1) {
    throw new Error("contract.staleAfterDays must be a positive integer.");
  }
  for (const authCase of config.exploration.authCases) {
    if (!authCase.path.startsWith("/") || authCase.path.startsWith("//")) {
      throw new Error(`Auth case path '${authCase.path}' must be an absolute API path, not a URL.`);
    }
    for (const [operationId, parameters] of Object.entries(config.exploration.parameterValues)) {
      if (!operationId) throw new Error("Exploration parameter values must be keyed by operationId.");
      for (const [parameterName, values] of Object.entries(parameters)) {
        if (!parameterName || !Array.isArray(values) || values.length === 0) {
          throw new Error(`Parameter values for ${operationId}.${parameterName} must be a non-empty array.`);
        }
        for (const [name, value] of Object.entries(config.metrics)) {
          if (value !== undefined && (!Number.isFinite(value) || value < 0 ||
              (name === "manualBaselineMinutes" && value === 0))) {
            throw new Error(`metrics.${name} must be a positive finite duration.`);
          }
        }
        for (const candidate of values) {
          if (typeof candidate.value !== "string" ||
              candidate.value.length > 256 ||
              (candidate.expectedStatus !== undefined &&
               (!Number.isInteger(candidate.expectedStatus) || candidate.expectedStatus < 100 || candidate.expectedStatus > 599))) {
            throw new Error(`Invalid parameter test value for ${operationId}.${parameterName}.`);
          }
        }
      }
    }
    if (!tokenVariablePattern.test(authCase.tokenEnv)) {
      throw new Error(`Invalid token environment variable name '${authCase.tokenEnv}'.`);
    }
    for (const status of [authCase.anonymousExpectedStatus, authCase.authenticatedExpectedStatus]) {
      if (status !== undefined && (!Number.isInteger(status) || status < 100 || status > 599)) {
        throw new Error(`Invalid expected HTTP status for auth case '${authCase.path}'.`);
      }
    }
  }
  if (config.ai.allowLiveTokens && !config.target.allowLiveExecution) {
    throw new Error("Live AI-token calls require target.allowLiveExecution to be explicitly enabled too.");
  }
}

export async function loadConfig(configPath: string): Promise<LoadedConfig> {
  const absolutePath = path.resolve(configPath);
  const raw = JSON.parse(await readFile(absolutePath, "utf8")) as PipelineConfig;
  validateConfig(raw);
  const configDirectory = path.dirname(absolutePath);
  return {
    config: raw,
    configDirectory,
    resolveFile: (file) => path.resolve(configDirectory, file)
  };
}
