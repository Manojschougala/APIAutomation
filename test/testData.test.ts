import assert from "node:assert/strict";
import test from "node:test";
import { generateTestData, orderTestData } from "../src/testData.js";

test("test data is dependency ordered regardless of declaration order", () => {
  const ordered = orderTestData([
    { id: "pet", dependsOn: ["owner"] },
    { id: "owner" },
    { id: "visit", dependsOn: ["pet", "owner"] }
  ]);
  assert.deepEqual(ordered.map((entity) => entity.id), ["owner", "pet", "visit"]);
});

test("test data rejects missing dependencies, cycles, and duplicate identifiers", () => {
  assert.throws(() => orderTestData([{ id: "pet", dependsOn: ["owner"] }]), /does not exist/);
  assert.throws(() => orderTestData([{ id: "a", dependsOn: ["b"] }, { id: "b", dependsOn: ["a"] }]), /cycle/);
  assert.throws(() => orderTestData([{ id: "same" }, { id: "same" }]), /duplicated/);
});

test("schema-backed fixtures generate required fields and validate date formats", () => {
  const fixtures = generateTestData([
    { id: "pet", schemaRef: "Pet", example: { name: "qa-pet" } }
  ], {
    Pet: {
      type: "object",
      required: ["name", "birthDate", "active"],
      properties: {
        name: { type: "string", minLength: 2 },
        birthDate: { type: "string", format: "date" },
        active: { type: "boolean" },
        nickname: { type: "string" }
      }
    }
  });
  assert.deepEqual(fixtures[0].data, {
    name: "qa-pet",
    birthDate: "2025-01-02",
    active: false
  });
  assert.throws(() => generateTestData([
    { id: "pet", schemaRef: "Pet", example: { birthDate: "not-a-date" } }
  ], {
    Pet: {
      type: "object",
      required: ["birthDate"],
      properties: { birthDate: { type: "string", format: "date" } }
    }
  }), /valid ISO date/);
  assert.throws(() => generateTestData([
    { id: "pet", schemaRef: "Pet", example: { birthDate: "2025-02-31" } }
  ], {
    Pet: {
      type: "object",
      required: ["birthDate"],
      properties: { birthDate: { type: "string", format: "date" } }
    }
  }), /valid ISO date/);
});
