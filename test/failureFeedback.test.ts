import assert from "node:assert/strict";
import test from "node:test";
import { buildFailureFeedback } from "../src/failureFeedback.js";
import type { GeneratedDataEntity } from "../src/testData.js";
import type { ExecutionResult, TestCase } from "../src/types.js";

test("failure feedback preserves evidence and expectations without applying speculative changes", () => {
  const testCase: TestCase = {
    name: "getPet anonymous",
    operationId: "getPet",
    path: "/pets/qa-1",
    method: "GET",
    auth: "anonymous",
    tier: "smoke",
    expectedStatus: 200
  };
  const result: ExecutionResult = {
    name: testCase.name,
    status: "failed",
    httpStatus: 503,
    durationMs: 42,
    error: "Expected HTTP 200, received 503."
  };
  const fixtures: GeneratedDataEntity[] = [{ id: "pet", data: { name: "qa-1", birthDate: "2025-01-02" } }];
  const feedback = buildFailureFeedback(
    { name: "qa", environment: "test" },
    [testCase],
    [result],
    fixtures,
    "2026-12-16T00:00:00.000Z"
  );
  const failure = feedback.failures[0];
  assert.equal(feedback.failures.length, 1);
  assert.equal(failure.evidence.observed.httpStatus, 503);
  assert.equal(failure.proposedUpdates.generatedTest.candidate.tier, "regression");
  assert.equal(failure.proposedUpdates.generatedTest.candidate.expectedStatus, 200);
  assert.equal(failure.proposedUpdates.generatedTest.preservesExpectedStatus, true);
  assert.deepEqual(failure.proposedUpdates.testData.fixtureSnapshot, fixtures);
  assert.deepEqual(failure.proposedUpdates.testData.proposedValueChanges, []);
  assert.equal(feedback.safeguards.appliedAutomatically, false);
  assert.equal(feedback.safeguards.failureDrivenChangesApplied, false);
});
