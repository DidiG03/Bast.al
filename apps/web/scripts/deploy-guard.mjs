// Stops a production build or deploy that would take the site down. Run before `opennextjs-cloudflare build`
// (npm run deploy, cf:build, cf:deploy):
//   node scripts/deploy-guard.mjs            checks the public settings the build bakes in
//   node scripts/deploy-guard.mjs --secrets  also asks Cloudflare that the Worker's secrets are set (names only)
//
// On 11 Dec 2026 a deploy without NEXT_PUBLIC_API_URL baked http://localhost:4000 into the build, and the site
// answered 500. A test publishable key (pk_test_) would sign everyone into Clerk's development instance instead.
//
// What the build sees, in Next's own order: the shell's environment first, then apps/web/.env.production. Wrangler's
// "vars" (what the Worker reads at run time) must say the same.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export const REQUIRED = ["NEXT_PUBLIC_API_URL", "NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY", "NEXT_PUBLIC_CLERK_SIGN_IN_URL", "NEXT_PUBLIC_CLERK_SIGN_UP_URL"];
export const REQUIRED_SECRETS = ["CLERK_SECRET_KEY", "REQUEST_INTEGRITY_SECRET"];

/** KEY=value lines, as dotenv reads them (comments and blank lines skipped, surrounding quotes taken off). */
export function parseEnvFile(text) {
  const out = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!match) continue;
    out[match[1]] = match[2].replace(/^(['"])(.*)\1$/, "$2");
  }
  return out;
}

/** wrangler.jsonc: JSON with // and /* comments and trailing commas. */
export function parseJsonc(text) {
  let out = "";
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      out += c;
      if (c === "\\") out += text[++i] ?? "";
      else if (c === '"') inString = false;
      continue;
    }
    if (c === '"') {
      inString = true;
      out += c;
    } else if (c === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") i++;
      out += "\n";
    } else if (c === "/" && text[i + 1] === "*") {
      i = text.indexOf("*/", i + 2);
      if (i === -1) break;
      i++;
    } else out += c;
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/g, "$1"));
}

/** The Clerk Frontend API host a publishable key is for ("clerk.shtatat.al"), or null when it can't be read. */
export function publishableKeyHost(key) {
  const encoded = /^pk_(?:live|test)_(.+)$/.exec(key ?? "")?.[1];
  if (!encoded) return null;
  try {
    const decoded = Buffer.from(encoded, "base64").toString("utf8");
    return decoded.endsWith("$") ? decoded.slice(0, -1) : null;
  } catch {
    return null;
  }
}

/**
 * Every problem with what a production build would use, as plain sentences; none means it's safe to build.
 * `env` is what the build sees; `vars` is wrangler.jsonc's "vars" (or null when there are none).
 */
export function deployProblems(env, vars) {
  const problems = [];
  for (const name of REQUIRED) {
    if (!env[name]?.trim()) problems.push(`${name} is missing: the build would bake in a fallback (the API at localhost:4000) and the site would fail.`);
  }
  const pk = env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY ?? "";
  if (pk.startsWith("pk_test_")) problems.push("NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY is a test key (pk_test_…): production must use the live instance's pk_live_ key.");
  else if (pk && !pk.startsWith("pk_live_")) problems.push("NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY isn't a Clerk publishable key (pk_live_…).");
  else if (pk && !publishableKeyHost(pk)) problems.push("NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY can't be read: it's cut short or mistyped.");

  const api = env.NEXT_PUBLIC_API_URL ?? "";
  if (api && !/^https:\/\//.test(api)) problems.push(`NEXT_PUBLIC_API_URL must be an https:// address in production, not "${api}".`);
  if (/localhost|127\.0\.0\.1|\[::1\]/.test(api)) problems.push(`NEXT_PUBLIC_API_URL points at this computer ("${api}"), not the live API.`);

  // CLERK_SECRET_KEY is set on the Worker with `wrangler secret put` and usually isn't in this shell. When it is, it
  // must be for the same (live) instance as the publishable key.
  const sk = env.CLERK_SECRET_KEY ?? "";
  if (sk && sk.startsWith("sk_test_")) problems.push("CLERK_SECRET_KEY is a test key (sk_test_…): it doesn't belong to the live instance the publishable key is for.");
  else if (sk && !sk.startsWith("sk_live_")) problems.push("CLERK_SECRET_KEY isn't a Clerk secret key (sk_live_…).");

  if (vars) {
    for (const name of REQUIRED) {
      if (!vars[name]) problems.push(`wrangler.jsonc "vars" has no ${name}: a deploy would remove it from the Worker.`);
      else if (env[name] && vars[name] !== env[name]) problems.push(`${name} differs between the build ("${env[name]}") and wrangler.jsonc "vars" ("${vars[name]}").`);
    }
    for (const name of REQUIRED_SECRETS) {
      if (name in vars) problems.push(`${name} is in wrangler.jsonc "vars", where anyone with the repo can read it: set it with \`wrangler secret put ${name}\` instead.`);
    }
  } else {
    problems.push('wrangler.jsonc has no "vars": a deploy would remove the public settings from the Worker.');
  }
  return problems;
}

/** Missing secret names, from `wrangler secret list --format json` output. */
export function missingSecrets(listJson) {
  const names = new Set(JSON.parse(listJson).map((secret) => secret.name));
  return REQUIRED_SECRETS.filter((name) => !names.has(name));
}

function main() {
  const root = new URL("..", import.meta.url).pathname;
  const file = join(root, ".env.production");
  const fromFile = existsSync(file) ? parseEnvFile(readFileSync(file, "utf8")) : {};
  const env = { ...fromFile };
  for (const name of [...REQUIRED, "CLERK_SECRET_KEY"]) if (process.env[name] !== undefined) env[name] = process.env[name];
  const wrangler = parseJsonc(readFileSync(join(root, "wrangler.jsonc"), "utf8"));

  const problems = deployProblems(env, wrangler.vars ?? null);
  if (process.argv.includes("--secrets")) {
    try {
      const listed = execFileSync("npx", ["wrangler", "secret", "list", "--format", "json"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
      for (const name of missingSecrets(listed)) problems.push(`The Worker has no ${name} secret: set it with \`wrangler secret put ${name}\`.`);
    } catch (error) {
      problems.push(`Couldn't ask Cloudflare which secrets the Worker has (${error instanceof Error ? error.message.split("\n")[0] : error}).`);
    }
  }

  if (problems.length > 0) {
    console.error("\nDeploy stopped: the production settings aren't safe to build with.\n");
    for (const problem of problems) console.error(`  ✗ ${problem}`);
    console.error("\nFix apps/web/.env.production and the \"vars\" in apps/web/wrangler.jsonc (they must match), then try again.\n");
    process.exit(1);
  }
  console.log(`Deploy check passed: live Clerk instance ${publishableKeyHost(env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY)}, API ${env.NEXT_PUBLIC_API_URL}.`);
}

if (import.meta.url === `file://${process.argv[1]}`) main();
