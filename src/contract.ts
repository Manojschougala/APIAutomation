import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import mammoth from "mammoth";
import type {
  ApiOperation,
  ContractFinding,
  FieldInventory,
  HttpMethod,
  PipelineConfig
} from "./types.js";

interface OpenApiDocument {
  openapi?: string;
  paths?: Record<string, Record<string, unknown>>;
  components?: { schemas?: Record<string, Record<string, unknown>> };
}

const methods = new Set<HttpMethod>(["GET", "HEAD", "OPTIONS", "POST", "PUT", "PATCH", "DELETE"]);
const safeMethods = new Set<HttpMethod>(["GET", "HEAD", "OPTIONS"]);

export interface ContractAudit {
  operations: ApiOperation[];
  findings: ContractFinding[];
  fields: FieldInventory[];
  codeRouteCount: number;
  documentedCodeRouteCount: number;
  schemas: Record<string, Record<string, unknown>>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function resolveSchema(schema: Record<string, unknown>, schemas: Record<string, Record<string, unknown>>): Record<string, unknown> {
  const ref = schema.$ref;
  if (typeof ref !== "string" || !ref.startsWith("#/components/schemas/")) return schema;
  const name = ref.slice("#/components/schemas/".length);
  return schemas[name] ?? schema;
}

function collectRequestFields(
  schemaValue: unknown,
  schemas: Record<string, Record<string, unknown>>,
  prefix = ""
): FieldInventory["requestFields"] {
  if (!isRecord(schemaValue)) return [];
  const schema = resolveSchema(schemaValue, schemas);
  if (!isRecord(schema.properties)) return [];
  const required = new Set(Array.isArray(schema.required) ? schema.required.filter((v): v is string => typeof v === "string") : []);
  const fields: FieldInventory["requestFields"] = [];
  for (const [name, rawProperty] of Object.entries(schema.properties)) {
    if (!isRecord(rawProperty)) continue;
    const fullName = prefix ? `${prefix}.${name}` : name;
    const property = resolveSchema(rawProperty, schemas);
    const type = typeof property.type === "string" ? property.type : "unknown";
    fields.push({
      name: fullName,
      required: required.has(name),
      type,
      ...(typeof property.format === "string" ? { format: property.format } : {})
    });
    if (isRecord(property.properties)) {
      fields.push(...collectRequestFields(property, schemas, fullName));
    }
  }
  return fields;
}

function validateSchemaDates(
  schemaValue: unknown,
  schemas: Record<string, Record<string, unknown>>,
  location: string,
  findings: ContractFinding[],
  visited = new Set<string>()
): void {
  if (!isRecord(schemaValue)) return;
  const ref = schemaValue.$ref;
  if (typeof ref === "string" && ref.startsWith("#/components/schemas/")) {
    if (visited.has(ref)) return;
    visited.add(ref);
    validateSchemaDates(resolveSchema(schemaValue, schemas), schemas, location, findings, visited);
  }
  const properties = isRecord(schemaValue.properties) ? schemaValue.properties : {};
  for (const [name, propertyValue] of Object.entries(properties)) {
    if (!isRecord(propertyValue)) continue;
    const property = resolveSchema(propertyValue, schemas);
    const propertyPath = `${location}.${name}`;
    const format = typeof property.format === "string" ? property.format : "";
    const isDateLike = /date|time/i.test(name) || /date|time/i.test(format);
    if (property.type === "string" && isDateLike) {
      if (format && format !== "date" && format !== "date-time") {
        findings.push({
          severity: "error",
          code: "INVALID_DATE_FORMAT",
          message: `Date-like field '${propertyPath}' uses unsupported format '${format}'; use date or date-time.`,
          path: propertyPath
        });
      } else if (!format) {
        findings.push({
          severity: "error",
          code: "MISSING_DATE_FORMAT",
          message: `Date-like field '${propertyPath}' must declare format: date or date-time.`,
          path: propertyPath
        });
      }
    }
    validateSchemaDates(property, schemas, propertyPath, findings, visited);
    if (isRecord(property.items)) {
      validateSchemaDates({ properties: { item: property.items } }, schemas, propertyPath, findings, visited);
    }
  }
}

function expectedStatus(operation: Record<string, unknown>): number {
  const responses = isRecord(operation.responses) ? operation.responses : {};
  const success = Object.keys(responses).find((status) => /^2\d\d$/.test(status));
  return success === undefined ? 200 : Number(success);
}

export function parseOpenApi(
  document: OpenApiDocument,
  sourceName = "OpenAPI document"
): ContractAudit {
  if (!document.openapi?.startsWith("3.") || !isRecord(document.paths)) {
    throw new Error(`${sourceName} must be an OpenAPI 3.x JSON document with paths.`);
  }
  const schemas = document.components?.schemas ?? {};
  const findings: ContractFinding[] = [];
  const operations: ApiOperation[] = [];
  const fields: FieldInventory[] = [];

  for (const [route, pathItem] of Object.entries(document.paths)) {
    if (!route.startsWith("/") || route.startsWith("//") || route.includes("\\") ||
        route.split("/").some((segment) => segment === "." || segment === "..")) {
      throw new Error(`${sourceName} contains an unsafe API path '${route}'.`);
    }
    if (!isRecord(pathItem)) continue;
    for (const [methodText, rawOperation] of Object.entries(pathItem)) {
      const method = methodText.toUpperCase() as HttpMethod;
      if (!methods.has(method) || !isRecord(rawOperation)) continue;
      const operationId = typeof rawOperation.operationId === "string"
        ? rawOperation.operationId
        : `${method.toLowerCase()}_${route.replace(/[^a-zA-Z0-9]+/g, "_")}`;
      const summary = typeof rawOperation.summary === "string" ? rawOperation.summary.trim() : "";
      if (!summary) {
        findings.push({
          severity: "warning",
          code: "INCOMPLETE_API_DOC",
          message: `Documented operation ${method} ${route} has no summary.`
        });
      }

      const operationParameters = Array.isArray(rawOperation.parameters) ? rawOperation.parameters : [];
      const pathParameters = Array.isArray(pathItem.parameters) ? pathItem.parameters : [];
      const parameters = [...pathParameters, ...operationParameters]
        .filter(isRecord)
        .map((parameter) => ({
          name: typeof parameter.name === "string" ? parameter.name : "",
          in: typeof parameter.in === "string" ? parameter.in : "",
          required: parameter.required === true,
          schema: isRecord(parameter.schema) ? parameter.schema : {}
        }));
      const requestBody = isRecord(rawOperation.requestBody) ? rawOperation.requestBody : {};
      const content = isRecord(requestBody.content) ? requestBody.content : {};
      const jsonBody = isRecord(content["application/json"]) ? content["application/json"] : {};
      const bodySchema = isRecord(jsonBody.schema) ? jsonBody.schema : undefined;
      if (bodySchema) {
        const requestFields = collectRequestFields(bodySchema, schemas);
        fields.push({ operationId, path: route, method, requestFields });
        validateSchemaDates(bodySchema, schemas, `${method} ${route} request`, findings);
      }
      for (const parameter of parameters) {
        validateSchemaDates({ properties: { [parameter.name]: parameter.schema } }, schemas, `${method} ${route} parameter`, findings);
      }

      operations.push({
        operationId,
        path: route,
        method,
        summary,
        parameters,
        expectedStatus: expectedStatus(rawOperation)
      });
    }
  }
  return {
    operations,
    findings,
    fields,
    codeRouteCount: 0,
    documentedCodeRouteCount: 0,
    schemas: document.components?.schemas ?? {}
  };
}

function parseCodeRoutes(value: unknown, sourceName: string): Array<{ method: HttpMethod; path: string }> {
  if (!isRecord(value) || !Array.isArray(value.routes)) {
    throw new Error(`${sourceName} must contain a routes array.`);
  }
  return value.routes.map((route, index) => {
    if (!isRecord(route) || typeof route.method !== "string" || typeof route.path !== "string") {
      throw new Error(`${sourceName} route at index ${index} must have method and path strings.`);
    }
    const method = route.method.toUpperCase() as HttpMethod;
    if (!methods.has(method) || !route.path.startsWith("/") || route.path.startsWith("//")) {
      throw new Error(`${sourceName} route at index ${index} has an unsupported method or unsafe path.`);
    }
    return { method, path: route.path };
  });
}

async function readRequirements(file: string): Promise<string> {
  if (path.extname(file).toLowerCase() === ".docx") {
    const result = await mammoth.extractRawText({ path: file });
    return result.value;
  }
  return readFile(file, "utf8");
}

function parseDocumentedRoutes(text: string): Set<string> {
  const documented = new Set<string>();
  const routePattern = /\b(GET|HEAD|OPTIONS|POST|PUT|PATCH|DELETE)\b(?:\s*\|\s*|\s+)(\/[A-Za-z0-9._~!$&'()*+,;=:@%/-]*)/gi;
  for (const match of text.matchAll(routePattern)) {
    const method = match[1].toUpperCase();
    const route = match[2].replace(/[.,;:]+$/, "");
    if (!route.startsWith("//")) documented.add(`${method} ${route}`);
  }
  return documented;
}

function getReviewDate(text: string): Date | undefined {
  const match = text.match(/<!--\s*api-last-reviewed:\s*(\d{4}-\d{2}-\d{2})\s*-->/i);
  if (!match) return undefined;
  const date = new Date(`${match[1]}T00:00:00.000Z`);
  return Number.isNaN(date.valueOf()) ? undefined : date;
}

export async function auditContract(
  config: PipelineConfig,
  resolveFile: (file: string) => string,
  now = new Date()
): Promise<ContractAudit> {
  const openApiFile = resolveFile(config.contract.openApiFile);
  const routeFile = resolveFile(config.contract.codeRoutesFile);
  const requirementsFile = resolveFile(config.contract.requirementsFile);
  const document = JSON.parse(await readFile(openApiFile, "utf8")) as OpenApiDocument;
  const audit = parseOpenApi(document, openApiFile);
  const codeRoutes = parseCodeRoutes(JSON.parse(await readFile(routeFile, "utf8")), routeFile);
  const requirements = await readRequirements(requirementsFile);
  const documentedRoutes = parseDocumentedRoutes(requirements);
  const openApiRoutes = new Set(audit.operations.map((operation) => `${operation.method} ${operation.path}`));
  const allDocumentedRoutes = new Set([...openApiRoutes, ...documentedRoutes]);

  for (const route of codeRoutes) {
    const routeKey = `${route.method} ${route.path}`;
    if (!allDocumentedRoutes.has(routeKey)) {
      audit.findings.push({
        severity: "error",
        code: "UNDOCUMENTED_CODE_ROUTE",
        message: `Code route ${routeKey} is not documented in OpenAPI or the requirements document.`,
        path: route.path
      });
    }
  }
  for (const operation of audit.operations) {
    const routeKey = `${operation.method} ${operation.path}`;
    if (!codeRoutes.some((route) => `${route.method} ${route.path}` === routeKey)) {
      audit.findings.push({
        severity: "warning",
        code: "DOCUMENTED_ROUTE_NOT_IN_CODE",
        message: `Documented operation ${routeKey} is not present in the code route inventory.`,
        path: operation.path
      });
    }
  }
  for (const routeKey of documentedRoutes) {
    if (!openApiRoutes.has(routeKey) && !codeRoutes.some((route) => `${route.method} ${route.path}` === routeKey)) {
      audit.findings.push({
        severity: "warning",
        code: "DOC_ROUTE_MISMATCH",
        message: `Requirements document mentions ${routeKey}, but it is absent from both OpenAPI and code inventory.`
      });
    }
    audit.codeRouteCount = codeRoutes.length;
    audit.documentedCodeRouteCount = codeRoutes.filter((route) =>
      allDocumentedRoutes.has(`${route.method} ${route.path}`)
    ).length;
  }

  const reviewDate = getReviewDate(requirements);
  if (!reviewDate) {
    audit.findings.push({
      severity: "warning",
      code: "DOC_REVIEW_DATE_MISSING",
      message: "Requirements document must include <!-- api-last-reviewed: YYYY-MM-DD -->."
    });
  } else {
    const ageDays = Math.floor((now.valueOf() - reviewDate.valueOf()) / 86400000);
    if (ageDays < -1) {
      audit.findings.push({
        severity: "warning",
        code: "DOC_REVIEW_DATE_FUTURE",
        message: "Requirements document review date is in the future."
      });
    } else if (ageDays > config.contract.staleAfterDays) {
      audit.findings.push({
        severity: "warning",
        code: "DOC_REVIEW_STALE",
        message: `Requirements document was last reviewed ${ageDays} days ago; review is due every ${config.contract.staleAfterDays} days.`
      });
    }
  }
  const modified = await stat(requirementsFile);
  if (modified.mtime.valueOf() > now.valueOf() + 86400000) {
    audit.findings.push({
      severity: "warning",
      code: "DOC_TIMESTAMP_IN_FUTURE",
      message: "Requirements document modification timestamp is in the future."
    });
  }
  return audit;
}

export function isSafeMethod(method: HttpMethod): method is "GET" | "HEAD" | "OPTIONS" {
  return safeMethods.has(method);
}
