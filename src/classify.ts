import type { ApiOperation, PipelineConfig, TestTier } from "./types.js";

export function classifyOperation(operation: ApiOperation, config: PipelineConfig): TestTier {
  return config.classification.smokeOperationIds.includes(operation.operationId) ? "smoke" : "regression";
}
