import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { JavaAdapter } from "./adapters/java.js";
import { JavaScriptAdapter } from "./adapters/javascript.js";
import type { TestAdapter } from "./adapters/types.js";
import { validateConfig } from "./config.js";
import { auditContract } from "./contract.js";
import { findMissingRequiredParameterValues, planExploration } from "./explorer.js";
import type { AgentProvider, ContractFinding, ExecutionResult, PipelineConfig } from "./types.js";
import { executeCases } from "./runner.js";
import { generateTestData } from "./testData.js";
import type { PipelineReport } from "./report.js";
import { countTier } from "./report.js";
import { buildFailureFeedback } from "./failureFeedback.js";

export interface PipelineOptions {
  adapter: "javascript" | "java";
  outputDirectory: string;
  execute: boolean;
  releaseStartedAt?: string;
  agentProvider?: AgentProvider;
  fetcher?: typeof fetch;
}

export interface PipelineStage<Input, Output> {
  readonly name: string;
  run(input: Input): Promise<Output>;
}

interface ContractStageInput {
  config: PipelineConfig;
  resolveFile: (file: string) => string;
}

interface ExplorationStageInput {
  audit: Awaited<ReturnType<typeof auditContract>>;
  config: PipelineConfig;
}

const contractStage: PipelineStage<ContractStageInput, Awaited<ReturnType<typeof auditContract>>> = {
  name: "contract-audit",
  run: ({ config, resolveFile }) => auditContract(config, resolveFile)
};

const explorationStage: PipelineStage<ExplorationStageInput, ReturnType<typeof planExploration>> = {
  name: "exploration-plan",
  run: async ({ audit, config }) => planExploration(audit.operations, config)
};

const adapters: Record<PipelineOptions["adapter"], TestAdapter> = {
  javascript: new JavaScriptAdapter(),
  java: new JavaAdapter()
};

export async function runPipeline(
  config: PipelineConfig,
  resolveFile: (file: string) => string,
  options: PipelineOptions
): Promise<PipelineReport> {
  const startedAt = Date.now();
  validateConfig(config);
  const releaseStartedAt = options.releaseStartedAt ? new Date(options.releaseStartedAt) : undefined;
  if (releaseStartedAt && (Number.isNaN(releaseStartedAt.valueOf()) || releaseStartedAt.valueOf() > startedAt)) {
    throw new Error("releaseStartedAt must be a valid timestamp in the past.");
  }
  if (options.agentProvider?.mode === "live" && !config.ai.allowLiveTokens) {
    throw new Error("Live agent-provider calls require ai.allowLiveTokens=true.");
  }

  const audit = await contractStage.run({ config, resolveFile });
  const testCases = await explorationStage.run({ audit, config });
  const explorationFindings: ContractFinding[] = findMissingRequiredParameterValues(audit.operations, config)
    .map(({ operationId, parameterName }) => ({
      severity: "warning",
      code: "EXPLORATION_VALUE_MISSING",
      message: `No safe configured or documented value is available for required parameter '${parameterName}' on '${operationId}'; its exploratory cases were skipped.`
    }));
  audit.findings.push(...explorationFindings);
  for (const authCase of config.exploration.authCases) {
    if (!audit.operations.some((operation) => operation.path === authCase.path)) {
      audit.findings.push({
        severity: "warning",
        code: "AUTH_CASE_ROUTE_NOT_FOUND",
        message: `Configured auth case path '${authCase.path}' is not present in the OpenAPI contract.`
      });
    }
  }
  for (const [operationId, parameters] of Object.entries(config.exploration.parameterValues)) {
    const operation = audit.operations.find((candidate) => candidate.operationId === operationId);
    if (!operation) {
      audit.findings.push({
        severity: "warning",
        code: "EXPLORATION_OPERATION_NOT_FOUND",
        message: `Configured exploration values reference unknown operation '${operationId}'.`
      });
      continue;
    }
    for (const parameterName of Object.keys(parameters)) {
      if (!operation.parameters.some((parameter) => parameter.name === parameterName)) {
        audit.findings.push({
          severity: "warning",
          code: "EXPLORATION_PARAMETER_NOT_FOUND",
          message: `Configured value references unknown parameter '${parameterName}' on '${operationId}'.`
        });
      }
    }
  }
  const generatedData = generateTestData(config.data.entities, audit.schemas);
  let executionResults: ExecutionResult[] = [];

  if (options.execute) {
    if (audit.findings.some((finding) => finding.severity === "error")) {
      throw new Error("Live execution stopped because contract audit contains errors.");
    }
    executionResults = await executeCases(testCases, config, audit.operations, options.fetcher);
  }

  const outputDirectory = path.resolve(options.outputDirectory);
  await mkdir(outputDirectory, { recursive: true });
  const generatedFiles = adapters[options.adapter].generate(testCases, config);
  for (const generated of generatedFiles) {
    await writeFile(path.join(outputDirectory, generated.fileName), generated.contents, "utf8");
  }
  const generatedFileNames = generatedFiles.map((file) => file.fileName);
  if (options.agentProvider) {
    const insights = await options.agentProvider.review({ findings: audit.findings, results: executionResults });
    await writeFile(path.join(outputDirectory, "agent-insights.json"), JSON.stringify(insights, null, 2), "utf8");
    generatedFileNames.push("agent-insights.json");
  }
  const completedAt = Date.now();
  const durationMs = completedAt - startedAt;
  const failureFeedback = buildFailureFeedback(
    config.target,
    testCases,
    executionResults,
    generatedData,
    new Date(completedAt).toISOString()
  );
  const failureCount = failureFeedback.failures.length;
  if (failureCount > 0) {
    await writeFile(path.join(outputDirectory, "failure-feedback.json"), JSON.stringify(failureFeedback, null, 2), "utf8");
    generatedFileNames.push("failure-feedback.json");
  }
  const metrics: PipelineReport["metrics"] = {
    codeRouteDocumentationCoveragePercent: audit.codeRouteCount === 0
      ? 100
      : Math.round((audit.documentedCodeRouteCount / audit.codeRouteCount) * 10000) / 100,
    plannedCases: testCases.length,
    smokeCases: countTier(testCases, "smoke"),
    regressionCases: countTier(testCases, "regression"),
    executedCases: executionResults.length,
    passedCases: executionResults.filter((result) => result.status === "passed").length,
    failedCases: executionResults.filter((result) => result.status === "failed").length,
    pipelineDurationMs: durationMs
  };
  if (releaseStartedAt) {
    metrics.releaseCycleTimeMinutes = Math.round(((completedAt - releaseStartedAt.valueOf()) / 60000) * 100) / 100;
  }
  if (config.metrics.manualBaselineMinutes !== undefined) {
    metrics.manualBaselineMinutes = config.metrics.manualBaselineMinutes;
  }
  if (config.metrics.manualBaselineMinutes !== undefined &&
      config.metrics.actualManualReviewMinutes !== undefined) {
    metrics.observedAutomationMinutes = Math.round(
      (durationMs / 60000 + config.metrics.actualManualReviewMinutes) * 100
    ) / 100;
    metrics.productivityGainPercent = config.metrics.manualBaselineMinutes === 0
      ? 0
      : Math.round(((config.metrics.manualBaselineMinutes - metrics.observedAutomationMinutes) /
        config.metrics.manualBaselineMinutes) * 10000) / 100;
  }

  const report: PipelineReport = {
    generatedAt: new Date(completedAt).toISOString(),
    target: { name: config.target.name, environment: config.target.environment },
    findings: audit.findings,
    fieldInventory: audit.fields,
    testCases,
    testDataOrder: generatedData.map((entity) => entity.id),
    generatedTestData: generatedData,
    failureFeedback: {
      status: failureCount > 0 ? "review_required" : "no_failures",
      failureCount,
      ...(failureCount > 0 ? { artifact: "failure-feedback.json" as const } : {})
    },
    executionResults,
    generatedFiles: generatedFileNames,
    metrics
  };
  await writeFile(path.join(outputDirectory, "pipeline-report.json"), JSON.stringify(report, null, 2), "utf8");
  return report;
}
