import type { ContractFinding, ExecutionResult, FieldInventory, TestCase, TestTier } from "./types.js";
import type { GeneratedDataEntity } from "./testData.js";
import type { FailureFeedback } from "./failureFeedback.js";

export interface PipelineReport {
  generatedAt: string;
  target: { name: string; environment: string };
  findings: ContractFinding[];
  fieldInventory: FieldInventory[];
  testCases: TestCase[];
  testDataOrder: string[];
  generatedTestData: GeneratedDataEntity[];
  failureFeedback: {
    status: "no_failures" | "review_required";
    failureCount: number;
    artifact?: "failure-feedback.json";
  };
  executionResults: ExecutionResult[];
  generatedFiles: string[];
  metrics: {
    codeRouteDocumentationCoveragePercent: number;
    plannedCases: number;
    smokeCases: number;
    regressionCases: number;
    executedCases: number;
    passedCases: number;
    failedCases: number;
    pipelineDurationMs: number;
    releaseCycleTimeMinutes?: number;
    manualBaselineMinutes?: number;
    observedAutomationMinutes?: number;
    productivityGainPercent?: number;
  };
}

export function countTier(cases: TestCase[], tier: TestTier): number {
  return cases.filter((testCase) => testCase.tier === tier).length;
}
