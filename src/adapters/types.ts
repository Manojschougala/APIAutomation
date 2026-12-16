import type { PipelineConfig, TestCase } from "../types.js";

export interface GeneratedFile {
  fileName: string;
  contents: string;
}

export interface TestAdapter {
  readonly id: "javascript" | "java";
  generate(cases: TestCase[], config: PipelineConfig): GeneratedFile[];
}
