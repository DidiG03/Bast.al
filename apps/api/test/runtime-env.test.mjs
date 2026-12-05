// Production is the default: only NODE_ENV=development or test turns the API
// docs on and HSTS and the content security policy off. A host that doesn't
// set NODE_ENV gets the safe settings.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { isLocalDev, apiDocsEnabled } = require("../dist/runtime-env.js");

test("unset or any other NODE_ENV counts as production", () => {
  for (const env of [{}, { NODE_ENV: "" }, { NODE_ENV: "production" }, { NODE_ENV: "staging" }]) {
    assert.equal(isLocalDev(env), false, JSON.stringify(env));
    assert.equal(apiDocsEnabled(env), false, JSON.stringify(env));
  }
});

test("local work and tests", () => {
  assert.equal(isLocalDev({ NODE_ENV: "development" }), true);
  assert.equal(isLocalDev({ NODE_ENV: "test" }), true);
  assert.equal(apiDocsEnabled({ NODE_ENV: "development" }), true);
});

test("API_DOCS=true opens the docs on purpose", () => {
  assert.equal(apiDocsEnabled({ API_DOCS: "true" }), true);
  assert.equal(apiDocsEnabled({ API_DOCS: "1" }), false);
});
