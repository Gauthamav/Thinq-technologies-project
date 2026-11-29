import assert from "node:assert/strict";
import test from "node:test";
import { resolveTrustedOrigin } from "../dist/config/origin.js";

test("production requires an explicit HTTPS origin", () => {
  assert.throws(() => resolveTrustedOrigin(undefined, true), /explicit HTTPS origin/);
  assert.throws(() => resolveTrustedOrigin("http://erp.example.test", true), /explicit HTTPS origin/);
  assert.equal(resolveTrustedOrigin("https://erp.example.test", true), "https://erp.example.test");
});

test("local development accepts the loopback origin and rejects non-origins", () => {
  assert.equal(resolveTrustedOrigin(undefined, false), "http://localhost:5173");
  assert.throws(() => resolveTrustedOrigin("https://erp.example.test/app", true), /exact HTTP or HTTPS origin/);
  assert.throws(() => resolveTrustedOrigin("ftp://erp.example.test", false), /exact HTTP or HTTPS origin/);
});
