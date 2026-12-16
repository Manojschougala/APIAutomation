export type Environment = "local" | "test" | "staging";
export type HttpMethod = "GET" | "HEAD" | "OPTIONS" | "POST" | "PUT" | "PATCH" | "DELETE";
export type Severity = "error" | "warning" | "info";
export type TestTier = "smoke" | "regression";

export interface TargetConfig {
  name: string;
  environment: Environment;
  baseUrl: string;
  allowedHosts: string[];
  allowLiveExecution: boolean;
  maxRequests: number;
  requestsPerMinute: number;
  timeoutMs: number;
}

export interface ContractConfig {
  openApiFile: string;
  codeRoutesFile: string;
  requirementsFile: string;
  staleAfterDays: number;
}

export interface AuthCaseConfig {
  path: string;
  tokenEnv: string;
  anonymousExpectedStatus?: number;
  authenticatedExpectedStatus?: number;
}

export interface ParameterValue {
  value: string;
  expectedStatus?: number;
}

export interface ExplorationConfig {
  maxCases: number;
  authCases: AuthCaseConfig[];
  parameterValues: Record<string, Record<string, ParameterValue[]>>;
}

export interface DataEntity {
  id: string;
  dependsOn?: string[];
  schemaRef?: string;
  example?: Record<string, unknown>;
}

export interface PipelineConfig {
  target: TargetConfig;
  contract: ContractConfig;
  exploration: ExplorationConfig;
  data: { entities: DataEntity[] };
  classification: { smokeOperationIds: string[] };
  ai: {
    tokenSensitiveOperationIds: string[];
    allowLiveTokens: boolean;
  };
  metrics: {
    manualBaselineMinutes?: number;
    actualManualReviewMinutes?: number;
  };
}

export interface ContractFinding {
  severity: Severity;
  code: string;
  message: string;
  path?: string;
}

export interface FieldInventory {
  operationId: string;
  path: string;
  method: HttpMethod;
  requestFields: Array<{ name: string; required: boolean; type: string; format?: string }>;
}

export interface ApiOperation {
  operationId: string;
  path: string;
  method: HttpMethod;
  summary: string;
  parameters: Array<{
    name: string;
    in: string;
    required: boolean;
    schema: Record<string, unknown>;
  }>;
  expectedStatus: number;
}

export interface TestCase {
  name: string;
  operationId: string;
  path: string;
  method: "GET" | "HEAD" | "OPTIONS";
  auth: "anonymous" | "bearer";
  tokenEnv?: string;
  tier: TestTier;
  expectedStatus: number;
}

export interface ExecutionResult {
  name: string;
  status: "passed" | "failed";
  httpStatus?: number;
  durationMs: number;
  error?: string;
}

export interface AgentProvider {
  readonly mode: "deterministic" | "live";
  review(input: {
    findings: ContractFinding[];
    results: ExecutionResult[];
  }): Promise<string[]>;
}
