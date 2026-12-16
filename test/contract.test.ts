import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { auditContract, parseOpenApi } from "../src/contract.js";
import { makeConfig } from "./helpers.js";

test("OpenAPI schema inventory distinguishes required/optional fields and validates date formats", () => {
  const audit = parseOpenApi({
    openapi: "3.0.3",
    paths: {
      "/records": {
        post: {
          operationId: "createRecord",
          summary: "Create a record",
          requestBody: {
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/Record" }
              }
            }
          },
          responses: { "201": { description: "Created" } }
        }
      }
    },
    components: {
      schemas: {
        Record: {
          type: "object",
          required: ["name", "createdAt"],
          properties: {
            name: { type: "string" },
            note: { type: "string" },
            createdAt: { type: "string", format: "date-time" },
            externalId: { type: "string", format: "uuid" },
            dueDate: { type: "string" }
          }
        }
      }
    }
  });

  assert.deepEqual(audit.fields[0].requestFields.map((field) => [field.name, field.required]), [
    ["name", true],
    ["note", false],
    ["createdAt", true],
    ["externalId", false],
    ["dueDate", false]
  ]);
  assert.ok(audit.findings.some((finding) => finding.code === "MISSING_DATE_FORMAT" && finding.path?.endsWith("dueDate")));
});

test("contract audit rejects undocumented code routes and flags stale or mismatched docs", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "api-contract-"));
  try {
    await writeFile(path.join(directory, "openapi.json"), JSON.stringify({
      openapi: "3.0.3",
      paths: { "/pets": { get: { operationId: "listPets", summary: "List pets", responses: { "200": {} } } } }
    }));
    await writeFile(path.join(directory, "routes.json"), JSON.stringify({
      routes: [{ method: "GET", path: "/pets" }, { method: "DELETE", path: "/secret" }]
    }));
    await writeFile(path.join(directory, "requirements.md"),
      "<!-- api-last-reviewed: 2020-01-01 -->\nGET /pets\nGET /stale-doc-route");
    const audit = await auditContract(
      makeConfig(),
      (file) => path.join(directory, file),
      new Date("2026-12-01T00:00:00Z")
    );
    assert.ok(audit.findings.some((finding) => finding.code === "UNDOCUMENTED_CODE_ROUTE" && finding.path === "/secret"));
    assert.ok(audit.findings.some((finding) => finding.code === "DOC_REVIEW_STALE"));
    assert.ok(audit.findings.some((finding) => finding.code === "DOC_ROUTE_MISMATCH"));
    assert.equal(audit.codeRouteCount, 2);
    assert.equal(audit.documentedCodeRouteCount, 1);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
