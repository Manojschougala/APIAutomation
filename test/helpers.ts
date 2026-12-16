import type { PipelineConfig } from "../src/types.js";

export function makeConfig(overrides: Partial<PipelineConfig> = {}): PipelineConfig {
  return {
    target: {
      name: "test-target",
      environment: "local",
      baseUrl: "http://127.0.0.1:8080",
      allowedHosts: ["127.0.0.1"],
      allowLiveExecution: false,
      maxRequests: 20,
      requestsPerMinute: 30,
      timeoutMs: 1000
    },
    contract: {
      openApiFile: "openapi.json",
      codeRoutesFile: "routes.json",
      requirementsFile: "requirements.md",
      staleAfterDays: 30
    },
    exploration: {
      maxCases: 10,
      authCases: [],
      parameterValues: {}
    },
    data: { entities: [] },
    classification: { smokeOperationIds: [] },
    ai: { tokenSensitiveOperationIds: [], allowLiveTokens: false },
    metrics: {},
    ...overrides
  };
}
