/**
 * True only when NODE_ENV says this is local work or a test run. Anything
 * else, unset included, counts as production: hosts don't always set
 * NODE_ENV, and the safe settings (no API docs, HSTS and a content security
 * policy, no error details) must not depend on someone remembering to.
 * `npm run start:dev` sets NODE_ENV=development.
 */
export function isLocalDev(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.NODE_ENV === "development" || env.NODE_ENV === "test";
}

/** The interactive API docs at /docs: local work only, unless API_DOCS=true turns them on. */
export function apiDocsEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return isLocalDev(env) || env.API_DOCS === "true";
}
