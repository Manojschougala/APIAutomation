import assert from "node:assert/strict";
import test from "node:test";
import { validateConfig } from "../src/config.js";
import { makeConfig } from "./helpers.js";

test("target configuration rejects production, wildcard hosts, and remote local targets", () => {
  const productionConfig = makeConfig();
  Object.assign(productionConfig.target, { environment: "production" });
  assert.throws(() => validateConfig(makeConfig({
    target: productionConfig.target
  })), /local, test, or staging/);
  assert.throws(() => validateConfig(makeConfig({
    target: { ...makeConfig().target, allowedHosts: ["*.example.com"] }
  })), /Wildcard/);
  assert.throws(() => validateConfig(makeConfig({
    target: {
      ...makeConfig().target,
      baseUrl: "https://api.example.com",
      allowedHosts: ["api.example.com"]
    }
  })), /Local targets/);
});

test("non-local target configuration requires HTTPS and an exact host allowlist", () => {
  assert.throws(() => validateConfig(makeConfig({
    target: {
      ...makeConfig().target,
      environment: "test",
      baseUrl: "http://api.example.com",
      allowedHosts: ["api.example.com"]
    }
  })), /HTTPS/);
  assert.throws(() => validateConfig(makeConfig({
    target: {
      ...makeConfig().target,
      environment: "staging",
      baseUrl: "https://api.example.com",
      allowedHosts: ["different.example.com"]
    }
  })), /not in allowedHosts/);
});

test("local IPv6 loopback is accepted as an exact authorized target", () => {
  const config = makeConfig({
    target: {
      ...makeConfig().target,
      baseUrl: "http://[::1]:8080",
      allowedHosts: ["::1"]
    }
  });
  assert.doesNotThrow(() => validateConfig(config));
});
