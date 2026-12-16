# API test automation framework

A TypeScript orchestrator for a repeatable API quality pipeline. It audits an OpenAPI contract against a code-route inventory and Markdown/Word requirements, plans bounded read-only exploration, orders fixture dependencies, classifies generated tests, and writes language-specific tests plus a JSON report. JavaScript and Java outputs are adapters; no agent or LLM service is called by default.

## Run locally

Requires Node.js 22 or later. Java output targets Java 17+ and JUnit Jupiter 5.

```sh
npm ci
npm test
node dist/src/cli.js --config pipeline.config.json --adapter javascript --output generated-tests
```

Select `--adapter java` for `GeneratedApiTests.java`; the sample Maven project in `generated-tests-java/` can compile the output with `mvn -f generated-tests-java/pom.xml test-compile`. The report is written beside the generated source as `pipeline-report.json`. Review and commit the generated test code into your team's Git repository when it is ready; the framework never commits or pushes changes. The example configuration targets loopback and has live execution disabled.

## Configure a team

Copy and update `pipeline.config.json`:

- `target` defines one explicit authorized target. Environments are restricted to `local`, `test`, or `staging`; hosts must be exact allowlist entries. Local HTTP is allowed only for loopback. `allowLiveExecution` is false by default.
- `contract.openApiFile` accepts OpenAPI 3.x JSON. YAML is not parsed. `codeRoutesFile` is the route inventory supplied by a language/framework adapter; inventory generation is intentionally separate so teams can map their Java or JavaScript router without fragile source-code guessing.
- `contract.requirementsFile` accepts Markdown or `.docx`. Markdown/Word text can identify routes as `GET /path` or in a `| GET | /path |` table. Include `<!-- api-last-reviewed: YYYY-MM-DD -->`; stale or missing review dates are reported. OpenAPI operations with missing summaries and routes that disagree across code, docs, and contract are surfaced in the report.
- `exploration.parameterValues` may supply values and expected HTTP statuses per `operationId` and parameter. If omitted, bounded examples, enums, defaults, and numeric min/max from OpenAPI are used. Missing required path/query values are reported and that operation is skipped. `authCases` explicitly configures anonymous and bearer expectations for a path; bearer tokens are read from the named environment variable and never written to generated files.
- `data.entities` is a dependency graph of example fixtures. Set `schemaRef` to an OpenAPI component to generate and validate deterministic required fields (including ISO dates); optional examples can override generated defaults. The report emits fixtures in stable topological order and rejects missing dependencies, cycles, or invalid fixture values. It does not create data by sending mutation requests.
- `classification.smokeOperationIds` explicitly marks smoke operations; other planned tests are regression. `ai.tokenSensitiveOperationIds` are excluded unless both `ai.allowLiveTokens` and `target.allowLiveExecution` are explicitly enabled.

The `examples/` files are a small working contract, route inventory, and requirements document. Replace them with your team's own inputs.

## Live execution and safety

CI defaults to contract audit, framework tests, test-code generation, and artifact upload. It does not call API endpoints or spend AI credits. The pipeline only plans/executes `GET`, `HEAD`, and `OPTIONS`; it does not discover arbitrary targets, brute-force credentials, fuzz uncontrolled inputs, or apply fixes. Request limits are capped at 50 total and 30 per minute, with a 10-second maximum timeout; redirects are not followed.

The CLI runner requires both `target.allowLiveExecution: true` and `--execute` (for example, `node dist/src/cli.js --config pipeline.config.json --execute`). Generated test sources also require that setting in the configuration used to generate them and `API_TEST_LIVE_CONFIRM=YES` at runtime. Their runtime URL must match the generated origin. Set `API_ENVIRONMENT` to the configured environment. Add only authorized test credentials as environment variables (for example `API_TEST_TOKEN`); never put credentials in configuration or fixtures.

## Reports, metrics, and extensions

The JSON report includes contract findings, required/optional request fields and date formats, documentation coverage, ordered test data, smoke/regression counts, execution outcomes, failure-feedback status, and pipeline duration. When an explicitly enabled `--execute` run fails, the pipeline writes `failure-feedback.json` with the exact failed case, observed status/error/latency, a proposed regression reproduction that preserves the current expected status, and the validated fixture snapshot. It proposes no fixture-value edits when a bodyless read-only request provides no evidence for them. The file is review-only: it does not edit sources, fixtures, or pass/fail expectations. CI uploads artifacts even when a test step fails. Results from separately executed Node/JUnit test commands are not ingested yet; use the built-in runner to produce this feedback artifact.

Pass `--release-started-at <ISO timestamp>` for release-cycle time. Set `metrics.manualBaselineMinutes` and `metrics.actualManualReviewMinutes` from measured team data to calculate productivity gain; otherwise no productivity estimate is emitted.

Implement `AgentProvider` to attach optional review insights in `agent-insights.json`. A provider marked `live` is refused unless `ai.allowLiveTokens` is explicitly enabled; provider output cannot change pass/fail results or apply code fixes. Implement `TestAdapter` to generate framework-specific test code. No provider credentials or service integrations are bundled.

The GitHub Actions workflow runs the safe default pipeline and uploads generated source and the report as an artifact. It does not auto-commit generated code or enable live API calls.
