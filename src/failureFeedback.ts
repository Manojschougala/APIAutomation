import type { GeneratedDataEntity } from "./testData.js";
import type { ExecutionResult, TargetConfig, TestCase } from "./types.js";

export interface FailureFeedback {
  schemaVersion: 1;
  generatedAt: string;
  target: { name: string; environment: string };
  failures: Array<{
    evidence: {
      testCase: TestCase;
      observed: ExecutionResult;
    };
    proposedUpdates: {
      generatedTest: {
        action: "add-regression-reproduction";
        candidate: TestCase;
        preservesExpectedStatus: true;
        requiresReview: true;
        rationale: string;
      };
      testData: {
        action: "review-current-fixtures";
        fixtureSnapshot: GeneratedDataEntity[];
        proposedValueChanges: [];
        rationale: string;
      };
    };
  }>;
  safeguards: {
    appliedAutomatically: false;
    expectedStatusesChanged: false;
    failureDrivenChangesApplied: false;
    fixtureValuesChanged: false;
  };
}

export function buildFailureFeedback(
  target: Pick<TargetConfig, "name" | "environment">,
  testCases: TestCase[],
  results: ExecutionResult[],
  fixtures: GeneratedDataEntity[],
  generatedAt = new Date().toISOString()
): FailureFeedback {
  const casesByName = new Map(testCases.map((testCase) => [testCase.name, testCase]));
  const failures = results
    .filter((result) => result.status === "failed")
    .map((observed) => {
      const failedCase = casesByName.get(observed.name);
      if (!failedCase) {
        throw new Error(`Failure result '${observed.name}' has no matching planned test case.`);
      }
      const candidate: TestCase = {
        ...failedCase,
        name: `regression reproduction: ${failedCase.name}`,
        tier: "regression"
      };
      return {
        evidence: { testCase: failedCase, observed },
        proposedUpdates: {
          generatedTest: {
            action: "add-regression-reproduction" as const,
            candidate,
            preservesExpectedStatus: true as const,
            requiresReview: true as const,
            rationale: "Replay the exact failed method, path, auth mode, and currently approved expected status as a regression case."
          },
          testData: {
            action: "review-current-fixtures" as const,
            fixtureSnapshot: fixtures,
            proposedValueChanges: [] as [],
            rationale: "The exploratory request is read-only and has no body. Keep the schema-generated fixture snapshot for diagnosis; no fixture values can be safely inferred from status/error evidence alone."
          }
        }
      };
    });

  return {
    schemaVersion: 1,
    generatedAt,
    target: { name: target.name, environment: target.environment },
    failures,
    safeguards: {
      appliedAutomatically: false,
      expectedStatusesChanged: false,
      failureDrivenChangesApplied: false,
      fixtureValuesChanged: false
    }
  };
}
