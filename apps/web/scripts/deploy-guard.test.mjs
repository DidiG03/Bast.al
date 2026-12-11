import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { deployProblems, missingSecrets, parseEnvFile, parseJsonc, publishableKeyHost } from "./deploy-guard.mjs";

const LIVE = {
  NEXT_PUBLIC_API_URL: "https://bastalapi-production.up.railway.app",
  NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: "pk_live_Y2xlcmsuc2h0YXRhdC5hbCQ",
  NEXT_PUBLIC_CLERK_SIGN_IN_URL: "/sign-in",
  NEXT_PUBLIC_CLERK_SIGN_UP_URL: "/sign-in",
};

test("the live settings pass", () => {
  assert.deepEqual(deployProblems(LIVE, { ...LIVE }), []);
  assert.deepEqual(deployProblems({ ...LIVE, CLERK_SECRET_KEY: "sk_live_abc" }, { ...LIVE }), []);
  assert.equal(publishableKeyHost(LIVE.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY), "clerk.shtatat.al");
});

test("a test publishable key stops the build", () => {
  const problems = deployProblems({ ...LIVE, NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: "pk_test_ZXhhbXBsZS5jbGVyay5hY2NvdW50cy5kZXYk" }, null);
  assert.ok(problems.some((p) => p.includes("test key (pk_test_")));
});

test("each missing public setting stops the build", () => {
  for (const name of ["NEXT_PUBLIC_API_URL", "NEXT_PUBLIC_CLERK_SIGN_IN_URL", "NEXT_PUBLIC_CLERK_SIGN_UP_URL", "NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY"]) {
    const env = { ...LIVE };
    delete env[name];
    const problems = deployProblems(env, { ...LIVE });
    assert.ok(problems.some((p) => p.startsWith(`${name} is missing`)), `${name} missing is reported`);
    assert.ok(deployProblems({ ...LIVE, [name]: "  " }, { ...LIVE }).some((p) => p.startsWith(`${name} is missing`)), `${name} blank is reported`);
  }
});

test("a local or plain-http API address stops the build", () => {
  assert.ok(deployProblems({ ...LIVE, NEXT_PUBLIC_API_URL: "http://localhost:4000" }, null).some((p) => p.includes("this computer")));
  assert.ok(deployProblems({ ...LIVE, NEXT_PUBLIC_API_URL: "http://api.example.com" }, null).some((p) => p.includes("https://")));
});

test("a test or malformed secret key, when present, stops the build", () => {
  assert.ok(deployProblems({ ...LIVE, CLERK_SECRET_KEY: "sk_test_abc" }, { ...LIVE }).some((p) => p.includes("CLERK_SECRET_KEY is a test key")));
  assert.ok(deployProblems({ ...LIVE, CLERK_SECRET_KEY: "abc" }, { ...LIVE }).some((p) => p.includes("isn't a Clerk secret key")));
});

test("wrangler vars must exist, match the build and hold no secrets", () => {
  assert.ok(deployProblems(LIVE, null).some((p) => p.includes('no "vars"')));
  const { NEXT_PUBLIC_API_URL: _, ...withoutApi } = LIVE;
  assert.ok(deployProblems(LIVE, withoutApi).some((p) => p.includes('"vars" has no NEXT_PUBLIC_API_URL')));
  assert.ok(deployProblems(LIVE, { ...LIVE, NEXT_PUBLIC_API_URL: "https://other.example" }).some((p) => p.includes("differs")));
  assert.ok(deployProblems(LIVE, { ...LIVE, CLERK_SECRET_KEY: "sk_live_x" }).some((p) => p.includes("wrangler secret put CLERK_SECRET_KEY")));
});

test("files are read the way dotenv and wrangler read them", () => {
  assert.deepEqual(parseEnvFile('# c\nA=1\n\nexport B="two"\nC=\'3\'\nbad line\n'), { A: "1", B: "two", C: "3" });
  assert.deepEqual(parseJsonc('{\n // note\n "a": "http://x//y", /* b */ "c": [1, 2,],\n}'), { a: "http://x//y", c: [1, 2] });
  assert.deepEqual(missingSecrets('[{"name":"CLERK_SECRET_KEY","type":"secret_text"}]'), ["REQUEST_INTEGRITY_SECRET"]);
});

test("the repo's own production settings pass", () => {
  const root = new URL("..", import.meta.url);
  const env = parseEnvFile(readFileSync(new URL(".env.production", root), "utf8"));
  const vars = parseJsonc(readFileSync(new URL("wrangler.jsonc", root), "utf8")).vars;
  assert.deepEqual(deployProblems(env, vars), []);
});
