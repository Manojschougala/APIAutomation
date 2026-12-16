import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { loadConfig } from "../src/config.js";
import { runPipeline } from "../src/pipeline.js";

test("safe pipeline generates tests, ordered fixtures, and measured release/productivity metrics", async () => {
  const configPath = path.resolve("pipeline.config.json");
  const loaded = await loadConfig(configPath);
  const config = {
    ...loaded.config,
    metrics: { manualBaselineMinutes: 60, actualManualReviewMinutes: 10 }
  };
  const outputDirectory = await mkdtemp(path.join(os.tmpdir(), "api-pipeline-"));
  try {
    const report = await runPipeline(config, loaded.resolveFile, {
      adapter: "javascript",
      outputDirectory,
      execute: false,
      releaseStartedAt: new Date(Date.now() - 120000).toISOString()
    });
    assert.equal(report.metrics.codeRouteDocumentationCoveragePercent, 100);
    assert.equal(report.metrics.plannedCases, 5);
    assert.equal(report.metrics.executedCases, 0);
    assert.deepEqual(report.failureFeedback, { status: "no_failures", failureCount: 0 });
    assert.ok(report.metrics.releaseCycleTimeMinutes !== undefined &&
      report.metrics.releaseCycleTimeMinutes >= 2);
    assert.ok(report.metrics.productivityGainPercent !== undefined &&
      report.metrics.productivityGainPercent > 80);
    assert.deepEqual(report.testDataOrder, ["owner", "pet"]);
    assert.deepEqual(report.generatedTestData[1].data, {
      name: "example-pet",
      birthDate: "2025-01-02"
    });
    const saved = JSON.parse(await readFile(path.join(outputDirectory, "pipeline-report.json"), "utf8"));
    assert.equal(saved.metrics.failedCases, 0);
    assert.ok(saved.generatedFiles.includes("api.generated.test.mjs"));
  } finally {
    await rm(outputDirectory, { recursive: true, force: true });
  }
});

test("failed live executions write a review-only feedback artifact with the original expectation", async () => {
  const loaded = await loadConfig(path.resolve("pipeline.config.json"));
  const config = {
    ...loaded.config,
    target: { ...loaded.config.target, allowLiveExecution: true },
    exploration: { ...loaded.config.exploration, maxCases: 1 }
  };
  const outputDirectory = await mkdtemp(path.join(os.tmpdir(), "api-pipeline-failure-"));
  try {
    const report = await runPipeline(config, loaded.resolveFile, {
      adapter: "javascript",
      outputDirectory,
      execute: true,
      fetcher: async () => new Response(null, { status: 503 })
    });
    assert.deepEqual(report.failureFeedback, {
      status: "review_required",
      failureCount: 1,
      artifact: "failure-feedback.json"
    });
    const feedback = JSON.parse(await readFile(path.join(outputDirectory, "failure-feedback.json"), "utf8"));
    assert.equal(feedback.failures[0].evidence.observed.httpStatus, 503);
    assert.equal(feedback.failures[0].proposedUpdates.generatedTest.candidate.expectedStatus, 200);
    assert.equal(feedback.safeguards.expectedStatusesChanged, false);
    assert.deepEqual(feedback.failures[0].proposedUpdates.testData.proposedValueChanges, []);
  } finally {
    await rm(outputDirectory, { recursive: true, force: true });
  }
});
