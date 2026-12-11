// Players can't reach staff endpoints: every route the API serves is checked for who may call it. A route that
// changes or reads someone else's data must sit behind AuthGuard and RolesGuard, and a Player calling a staff-only
// route is refused with 403 by RolesGuard itself. Read from the controllers' own decorators, so a new route that
// forgets its guard fails here.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
require("reflect-metadata");
const { ForbiddenException } = require("@nestjs/common");
const { GUARDS_METADATA, PATH_METADATA, METHOD_METADATA } = require("@nestjs/common/constants");
const { Reflector } = require("@nestjs/core");
const { AuthGuard } = require("../dist/auth/auth.guard.js");
const { RolesGuard } = require("../dist/auth/roles.guard.js");
const { ROLES_KEY } = require("../dist/auth/roles.decorator.js");

const CONTROLLERS = [
  ["bets/bets.controller.js", "BetsController"],
  ["bets/risk.controller.js", "RiskController"],
  ["casino/casino.controller.js", "CasinoController"],
  ["casino/house-games.controller.js", "HouseGamesController"],
  ["commissions/commissions.controller.js", "CommissionsController"],
  ["commissions/players.controller.js", "PlayersController"],
  ["notifications/notifications.controller.js", "NotificationsController"],
  ["odds/odds.controller.js", "OddsController"],
  ["realtime/realtime.controller.js", "RealtimeController"],
  ["tracker/tracker.controller.js", "TrackerController"],
  ["users/users.controller.js", "UsersController"],
];

/**
 * Signed-in routes open to any role, because each answers only about the caller (their own notifications, profile,
 * sessions, live stream) or checks the hierarchy itself (a user's page: 403 outside the caller's team).
 */
const ANY_ROLE = new Set([
  "NotificationsController.*",
  "RealtimeController.*",
  "UsersController.me",
  "UsersController.security",
  "UsersController.revokeSession",
  "UsersController.revokeOthers",
  "UsersController.getOne",
]);
/** The one route with no sign-in: the one-time first Super Admin setup, which checks its own setup secret. */
const NO_SIGN_IN = new Set(["UsersController.bootstrap"]);

function routes() {
  const out = [];
  for (const [file, name] of CONTROLLERS) {
    const Controller = require(`../dist/${file}`)[name];
    assert.ok(Controller, `${name} is exported from ${file}`);
    const classGuards = Reflect.getMetadata(GUARDS_METADATA, Controller) ?? [];
    const classRoles = Reflect.getMetadata(ROLES_KEY, Controller);
    for (const key of Object.getOwnPropertyNames(Controller.prototype)) {
      const handler = Controller.prototype[key];
      if (key === "constructor" || typeof handler !== "function" || Reflect.getMetadata(METHOD_METADATA, handler) === undefined) continue;
      out.push({
        id: `${name}.${key}`,
        path: `${Reflect.getMetadata(PATH_METADATA, Controller)}/${Reflect.getMetadata(PATH_METADATA, handler)}`,
        handler,
        Controller,
        guards: [...classGuards, ...(Reflect.getMetadata(GUARDS_METADATA, handler) ?? [])],
        roles: Reflect.getMetadata(ROLES_KEY, handler) ?? classRoles,
      });
    }
  }
  return out;
}

const audit = { log: async () => undefined };
const context = (route, role) => ({
  getHandler: () => route.handler,
  getClass: () => route.Controller,
  switchToHttp: () => ({ getRequest: () => ({ headers: {}, actor: { id: "u1", role } }) }),
});

test("every route needs a sign-in and a role check, unless it only answers about the caller", () => {
  const all = routes();
  assert.ok(all.length > 100, `found the routes (${all.length})`);
  const missing = [];
  for (const route of all) {
    if (NO_SIGN_IN.has(route.id)) continue;
    const anyRole = ANY_ROLE.has(route.id) || ANY_ROLE.has(`${route.id.split(".")[0]}.*`);
    const authed = route.guards.includes(AuthGuard);
    const roleChecked = route.guards.includes(RolesGuard) && Array.isArray(route.roles) && route.roles.length > 0;
    if (!authed || (!anyRole && !roleChecked)) missing.push(`${route.id} (${route.path})`);
  }
  assert.deepEqual(missing, [], "routes without AuthGuard + RolesGuard + @Roles");
});

test("a Player calling any staff-only route is refused with 403", async () => {
  const guard = new RolesGuard(new Reflector(), audit);
  const staffOnly = routes().filter((route) => Array.isArray(route.roles) && route.roles.length > 0 && !route.roles.includes("PLAYER"));
  assert.ok(staffOnly.length > 40, `found the staff-only routes (${staffOnly.length})`);
  for (const route of staffOnly) {
    await assert.rejects(guard.canActivate(context(route, "PLAYER")), ForbiddenException, `${route.id} refuses a Player`);
    // Someone the route is for gets through.
    assert.equal(await guard.canActivate(context(route, route.roles[0])), true, `${route.id} lets ${route.roles[0]} in`);
  }
});
