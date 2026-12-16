import { loadConfig } from "./config.js";
import { runPipeline } from "./pipeline.js";

interface CliArgs {
  config: string;
  adapter: "javascript" | "java";
  output: string;
  execute: boolean;
  releaseStartedAt?: string;
}

function parseArgs(args: string[]): CliArgs {
  const result: CliArgs = {
    config: "pipeline.config.json",
    adapter: "javascript",
    output: "generated-tests",
    execute: false
  };
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--execute") result.execute = true;
    else if (arg === "--config" || arg === "--adapter" || arg === "--output" || arg === "--release-started-at") {
      const value = args[index + 1];
      if (!value) throw new Error(`Missing value after ${arg}.`);
      index += 1;
      if (arg === "--config") result.config = value;
      else if (arg === "--output") result.output = value;
      else if (arg === "--release-started-at") result.releaseStartedAt = value;
      else if (value === "javascript" || value === "java") result.adapter = value;
      else throw new Error("--adapter must be javascript or java.");
    } else {
      throw new Error(`Unknown argument '${arg}'.`);
    }
  }
  return result;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const loaded = await loadConfig(args.config);
  const report = await runPipeline(loaded.config, loaded.resolveFile, {
    adapter: args.adapter,
    outputDirectory: args.output,
    execute: args.execute,
    ...(args.releaseStartedAt ? { releaseStartedAt: args.releaseStartedAt } : {})
  });
  console.log(JSON.stringify(report.metrics, null, 2));
  if (report.findings.some((finding) => finding.severity === "error") || report.metrics.failedCases > 0) {
    process.exitCode = 1;
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Pipeline failed.");
  process.exitCode = 1;
});
