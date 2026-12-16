import type { ApiOperation, PipelineConfig, TestCase } from "./types.js";
import { isSafeMethod } from "./contract.js";
import { classifyOperation } from "./classify.js";

export function planExploration(operations: ApiOperation[], config: PipelineConfig): TestCase[] {
  const cases: TestCase[] = [];
  const authByPath = new Map(config.exploration.authCases.map((authCase) => [authCase.path, authCase]));
  const sensitiveOperations = new Set(config.ai.tokenSensitiveOperationIds);

  for (const operation of operations) {
    const method = operation.method;
    if (!isSafeMethod(method)) continue;
    if (sensitiveOperations.has(operation.operationId) &&
        !(config.ai.allowLiveTokens && config.target.allowLiveExecution)) continue;

    const tier = classifyOperation(operation, config);
    const requiredPathParameters = operation.parameters.filter((parameter) => parameter.in === "path");
    const baselinePathValues = new Map<string, string>();
    let canBuildPath = true;
    for (const parameter of requiredPathParameters) {
      const values = valuesFor(operation, parameter.name, parameter.schema, config);
      if (values.length === 0) {
        canBuildPath = false;
        break;
      }
      baselinePathValues.set(parameter.name, values[0].value);
    }
    if (!canBuildPath) continue;

    const basePath = applyPathValues(operation.path, baselinePathValues);
    const requiredQuery = operation.parameters.filter((parameter) => parameter.in === "query" && parameter.required);
    const requiredQueryValues: Array<{ name: string; value: string }> = [];
    for (const parameter of requiredQuery) {
      const values = valuesFor(operation, parameter.name, parameter.schema, config);
      if (values.length === 0) {
        canBuildPath = false;
        break;
      }
      requiredQueryValues.push({ name: parameter.name, value: values[0].value });
    }
    if (!canBuildPath) continue;
    const baseRequestPath = appendQuery(basePath, requiredQueryValues);
    const authCase = authByPath.get(operation.path);
    addCases(cases, operation, baseRequestPath, operation.expectedStatus, "baseline", tier, method, authCase);

    for (const parameter of operation.parameters) {
      const values = valuesFor(operation, parameter.name, parameter.schema, config);
      for (const candidate of values) {
        if (parameter.in === "path") {
          if (candidate.value === baselinePathValues.get(parameter.name) && candidate.expectedStatus === undefined) continue;
          const pathValues = new Map(baselinePathValues);
          pathValues.set(parameter.name, candidate.value);
          addCases(
            cases,
            operation,
            appendQuery(applyPathValues(operation.path, pathValues), requiredQueryValues),
            candidate.expectedStatus ?? operation.expectedStatus,
            `${parameter.name}=${candidate.value}`,
            tier,
            method,
            authCase,
            candidate.expectedStatus !== undefined
          );
        } else if (parameter.in === "query") {
          if (candidate.value === requiredQueryValues.find((item) => item.name === parameter.name)?.value &&
              candidate.expectedStatus === undefined) continue;
          addCases(
            cases,
            operation,
            appendQuery(basePath, [...requiredQueryValues.filter((item) => item.name !== parameter.name), {
              name: parameter.name,
              value: candidate.value
            }]),
            candidate.expectedStatus ?? operation.expectedStatus,
            `${parameter.name}=${candidate.value}`,
            tier,
            method,
            authCase,
            candidate.expectedStatus !== undefined
          );
        }
      }
    }
  }
  return cases.slice(0, Math.min(config.exploration.maxCases, config.target.maxRequests));
}

export function findMissingRequiredParameterValues(
  operations: ApiOperation[],
  config: PipelineConfig
): Array<{ operationId: string; parameterName: string }> {
  const missing: Array<{ operationId: string; parameterName: string }> = [];
  for (const operation of operations) {
    if (!isSafeMethod(operation.method)) continue;
    for (const parameter of operation.parameters) {
      if ((parameter.in === "path" || (parameter.in === "query" && parameter.required)) &&
          valuesFor(operation, parameter.name, parameter.schema, config).length === 0) {
        missing.push({ operationId: operation.operationId, parameterName: parameter.name });
      }
    }
  }
  return missing;
}

function valuesFor(
  operation: ApiOperation,
  parameterName: string,
  schema: Record<string, unknown>,
  config: PipelineConfig
): Array<{ value: string; expectedStatus?: number }> {
  const configured = config.exploration.parameterValues[operation.operationId]?.[parameterName];
  if (configured?.length) return configured;
  const enumValues = Array.isArray(schema.enum) ? schema.enum.filter((value): value is string | number => typeof value === "string" || typeof value === "number") : [];
  if (enumValues.length > 0) return enumValues.map((value) => ({ value: String(value) }));
  const numericValues = [schema.minimum, schema.maximum, schema.default]
    .filter((value): value is number => typeof value === "number")
    .map((value) => ({ value: String(value) }));
  if (numericValues.length > 0) {
    return [...new Map(numericValues.map((item) => [item.value, item])).values()];
  }
  const example = schema.example ?? schema.default;
  return typeof example === "string" || typeof example === "number" ? [{ value: String(example) }] : [];
}

function applyPathValues(path: string, values: Map<string, string>): string {
  let result = path;
  for (const [name, value] of values) {
    if (value === "." || value === ".." || value.includes("/") || value.includes("\\")) {
      throw new Error(`Unsafe path parameter value for '${name}'.`);
    }
    result = result.replaceAll(`{${name}}`, encodeURIComponent(value));
  }
  return result;
}

function appendQuery(path: string, values: Array<{ name: string; value: string }>): string {
  if (values.length === 0) return path;
  const query = values.map(({ name, value }) =>
    `${encodeURIComponent(name)}=${encodeURIComponent(value)}`
  ).join("&");
  return `${path}${path.includes("?") ? "&" : "?"}${query}`;
}

function addCases(
  cases: TestCase[],
  operation: ApiOperation,
  requestPath: string,
  expectedStatus: number,
  scenario: string,
  tier: TestCase["tier"],
  method: TestCase["method"],
  authCase?: PipelineConfig["exploration"]["authCases"][number],
  explicitExpectedStatus = false
): void {
  const suffix = scenario === "baseline" ? "" : ` ${scenario}`;
  cases.push({
    name: `${operation.operationId}${suffix} anonymous`,
    operationId: operation.operationId,
    path: requestPath,
    method,
    auth: "anonymous",
    tier,
    expectedStatus: explicitExpectedStatus ? expectedStatus : authCase?.anonymousExpectedStatus ?? expectedStatus
  });
  if (authCase) {
    cases.push({
      name: `${operation.operationId}${suffix} authenticated`,
      operationId: operation.operationId,
      path: requestPath,
      method,
      auth: "bearer",
      tokenEnv: authCase.tokenEnv,
      tier,
      expectedStatus: explicitExpectedStatus ? expectedStatus : authCase.authenticatedExpectedStatus ?? expectedStatus
    });
  }
}
