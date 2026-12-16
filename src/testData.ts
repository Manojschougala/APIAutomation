import type { DataEntity } from "./types.js";

export interface GeneratedDataEntity {
  id: string;
  data: Record<string, unknown>;
}

export function orderTestData(entities: DataEntity[]): DataEntity[] {
  const byId = new Map<string, DataEntity>();
  for (const entity of entities) {
    if (!entity.id || byId.has(entity.id)) {
      throw new Error(`Test-data entity id '${entity.id}' is empty or duplicated.`);
    }
    byId.set(entity.id, entity);
  }

  const temporary = new Set<string>();
  const permanent = new Set<string>();
  const ordered: DataEntity[] = [];
  function visit(id: string): void {
    if (permanent.has(id)) return;
    if (temporary.has(id)) throw new Error(`Test-data dependency cycle detected at '${id}'.`);
    const entity = byId.get(id);
    if (!entity) throw new Error(`Test-data dependency '${id}' does not exist.`);
    temporary.add(id);
    for (const dependency of entity.dependsOn ?? []) visit(dependency);
    temporary.delete(id);
    permanent.add(id);
    ordered.push(entity);
  }
  for (const entity of entities) visit(entity.id);
  return ordered;
}

export function generateTestData(
  entities: DataEntity[],
  schemas: Record<string, Record<string, unknown>>
): GeneratedDataEntity[] {
  return orderTestData(entities).map((entity) => {
    const schema = entity.schemaRef ? resolveReference({ $ref: entity.schemaRef }, schemas) : undefined;
    if (entity.schemaRef && !schema) {
      throw new Error(`Test-data entity '${entity.id}' references unknown schema '${entity.schemaRef}'.`);
    }
    const generatedValue = schema ? buildValue(schema, schemas, entity.id) : {};
    if (!isRecord(generatedValue)) {
      throw new Error(`Test-data schema for '${entity.id}' must generate an object fixture.`);
    }
    const data = entity.example ? mergeObjects(generatedValue, entity.example) : generatedValue;
    if (schema) validateValue(data, schema, schemas, entity.id);
    return { id: entity.id, data };
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function resolveReference(
  schema: Record<string, unknown>,
  schemas: Record<string, Record<string, unknown>>
): Record<string, unknown> | undefined {
  const ref = schema.$ref;
  if (typeof ref !== "string") return schema;
  const prefix = "#/components/schemas/";
  const name = ref.startsWith(prefix) ? ref.slice(prefix.length) : ref;
  return schemas[name];
}

function buildValue(
  schemaValue: Record<string, unknown>,
  schemas: Record<string, Record<string, unknown>>,
  location: string
): unknown {
  const schema = resolveReference(schemaValue, schemas);
  if (!schema) throw new Error(`Unable to resolve schema for '${location}'.`);
  if (Array.isArray(schema.enum)) {
    if (schema.enum.length === 0) throw new Error(`Schema for '${location}' has an empty enum.`);
    return schema.enum[0];
  }
  if (schema.example !== undefined) return schema.example;
  if (schema.default !== undefined) return schema.default;

  const properties = isRecord(schema.properties) ? schema.properties : undefined;
  const type = typeof schema.type === "string" ? schema.type : properties ? "object" : undefined;
  if (type === "object") {
    const required = new Set(Array.isArray(schema.required) ? schema.required.filter((item): item is string => typeof item === "string") : []);
    const result: Record<string, unknown> = {};
    for (const [name, propertyValue] of Object.entries(properties ?? {})) {
      if (!isRecord(propertyValue)) continue;
      if (!required.has(name) && propertyValue.example === undefined && propertyValue.default === undefined) continue;
      result[name] = buildValue(propertyValue, schemas, `${location}.${name}`);
    }
    return result;
  }
  if (type === "array") {
    const itemSchema = schema.items;
    if (!isRecord(itemSchema)) throw new Error(`Array schema for '${location}' has no item schema.`);
    const minItems = typeof schema.minItems === "number" ? schema.minItems : 0;
    const maxItems = typeof schema.maxItems === "number" ? schema.maxItems : 10;
    if (minItems > maxItems || minItems > 10) {
      throw new Error(`Array constraints for '${location}' exceed the supported fixture limit.`);
    }
    return Array.from({ length: minItems }, (_, index) => buildValue(itemSchema, schemas, `${location}[${index}]`));
  }
  if (type === "string") return buildString(schema, location);
  if (type === "integer" || type === "number") return buildNumber(schema, type, location);
  if (type === "boolean") return false;
  if (schema.nullable === true) return null;
  throw new Error(`Cannot safely generate a fixture value for '${location}' without an example or supported type.`);
}

function buildString(schema: Record<string, unknown>, location: string): string {
  const minLength = typeof schema.minLength === "number" ? schema.minLength : 1;
  const maxLength = typeof schema.maxLength === "number" ? schema.maxLength : 64;
  if (minLength > maxLength || maxLength > 256) {
    throw new Error(`String constraints for '${location}' exceed the supported fixture limit.`);
  }
  const format = schema.format;
  if (format === "date") return "2025-01-02";
  if (format === "date-time") return "2025-01-02T03:04:05Z";
  if (format === "uuid") return "00000000-0000-4000-8000-000000000001";
  if (format === "email") return "qa@example.invalid";
  if (format === "uri" || format === "url") return "https://example.invalid/resource";
  if (schema.pattern !== undefined) {
    throw new Error(`Cannot generate a safe string for '${location}' with pattern; provide an example.`);
  }
  const value = "x".repeat(Math.max(1, minLength));
  if (value.length > maxLength) throw new Error(`String constraints for '${location}' cannot be satisfied.`);
  return value;
}

function buildNumber(schema: Record<string, unknown>, type: string, location: string): number {
  const min = typeof schema.minimum === "number" ? schema.minimum : 0;
  const max = typeof schema.maximum === "number" ? schema.maximum : Number.MAX_SAFE_INTEGER;
  const multipleOf = typeof schema.multipleOf === "number" && schema.multipleOf > 0 ? schema.multipleOf : 1;
  if (min > max) throw new Error(`Numeric constraints for '${location}' are contradictory.`);
  let value = Math.ceil(min / multipleOf) * multipleOf;
  if (type === "integer") value = Math.ceil(value);
  if (value > max) throw new Error(`Numeric constraints for '${location}' cannot be satisfied.`);
  return value;
}

function mergeObjects(base: Record<string, unknown>, override: Record<string, unknown>): Record<string, unknown> {
  const result = { ...base };
  for (const [key, value] of Object.entries(override)) {
    const baseValue = result[key];
    result[key] = isRecord(value) && isRecord(baseValue)
      ? mergeObjects(baseValue, value)
      : value;
  }
  return result;
}

function validateValue(
  value: unknown,
  schemaValue: Record<string, unknown>,
  schemas: Record<string, Record<string, unknown>>,
  location: string
): void {
  const schema = resolveReference(schemaValue, schemas);
  if (!schema) throw new Error(`Unable to resolve schema for '${location}'.`);
  if (Array.isArray(schema.enum) && !schema.enum.some((candidate) => Object.is(candidate, value))) {
    throw new Error(`Fixture value at '${location}' is not in the allowed enum.`);
  }
  const properties = isRecord(schema.properties) ? schema.properties : undefined;
  const type = typeof schema.type === "string" ? schema.type : properties ? "object" : undefined;
  if (type === "object") {
    if (!isRecord(value)) throw new Error(`Fixture value at '${location}' must be an object.`);
    const required = Array.isArray(schema.required) ? schema.required.filter((item): item is string => typeof item === "string") : [];
    for (const name of required) {
      if (!(name in value)) throw new Error(`Fixture at '${location}' is missing required field '${name}'.`);
    }
    for (const [name, child] of Object.entries(value)) {
      const property = properties?.[name];
      if (isRecord(property)) validateValue(child, property, schemas, `${location}.${name}`);
    }
  } else if (type === "array") {
    if (!Array.isArray(value)) throw new Error(`Fixture value at '${location}' must be an array.`);
    if (typeof schema.minItems === "number" && value.length < schema.minItems) {
      throw new Error(`Fixture array at '${location}' is shorter than minItems.`);
    }
    if (typeof schema.maxItems === "number" && value.length > schema.maxItems) {
      throw new Error(`Fixture array at '${location}' exceeds maxItems.`);
    }
    const itemSchema = schema.items;
    if (isRecord(itemSchema)) value.forEach((item, index) => validateValue(item, itemSchema, schemas, `${location}[${index}]`));
  } else if (type === "string") {
    if (typeof value !== "string") throw new Error(`Fixture value at '${location}' must be a string.`);
    if (typeof schema.minLength === "number" && value.length < schema.minLength) throw new Error(`Fixture string at '${location}' is shorter than minLength.`);
    if (typeof schema.maxLength === "number" && value.length > schema.maxLength) throw new Error(`Fixture string at '${location}' exceeds maxLength.`);
    if (typeof schema.pattern === "string" && !new RegExp(schema.pattern).test(value)) throw new Error(`Fixture string at '${location}' does not match pattern.`);
    if (schema.format === "date" && !isValidIsoDate(value)) throw new Error(`Fixture at '${location}' must use a valid ISO date.`);
    if (schema.format === "date-time" && !isValidIsoDateTime(value)) throw new Error(`Fixture at '${location}' must use a valid ISO date-time.`);
  } else if (type === "integer") {
    if (typeof value !== "number" || !Number.isInteger(value)) throw new Error(`Fixture value at '${location}' must be an integer.`);
    validateNumberBounds(value, schema, location);
  } else if (type === "number") {
    if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(`Fixture value at '${location}' must be a finite number.`);
    validateNumberBounds(value, schema, location);
  } else if (type === "boolean" && typeof value !== "boolean") {
    throw new Error(`Fixture value at '${location}' must be a boolean.`);
  }
}

function validateNumberBounds(value: number, schema: Record<string, unknown>, location: string): void {
  if (typeof schema.minimum === "number" && value < schema.minimum) throw new Error(`Fixture at '${location}' is below minimum.`);
  if (typeof schema.maximum === "number" && value > schema.maximum) throw new Error(`Fixture at '${location}' exceeds maximum.`);
  if (typeof schema.multipleOf === "number" &&
      Math.abs(value / schema.multipleOf - Math.round(value / schema.multipleOf)) > 1e-10) {
    throw new Error(`Fixture at '${location}' is not a multipleOf value.`);
  }
}

function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}

function isValidIsoDateTime(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) return false;
  return isValidIsoDate(value.slice(0, 10)) && !Number.isNaN(Date.parse(value));
}
