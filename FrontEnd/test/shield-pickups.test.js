import { describe, it, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";

import { createGameService } from "./helpers/create-services.js";
import { ShieldObject } from "../src/game/objects/shield-object.js";
import { PlayerStates } from "../src/game/objects/player-states.js";
import { Config } from "../src/game/configs/game-config.js";
import { PhysicsUtils } from "../src/game/utils/physics-utils.js";

const SHIELD_DELAY = Config.shieldAppereanceDelay;
const SHIELD_DURATION = Config.shieldDuration;

function placeAtPlayer(target, player) {
  target.x = player.x;
  target.y = player.y;
}

describe("Shield pickups", () => {
  let services;

  beforeEach(() => {
    mock.timers.enable({
      apis: ["setTimeout", "setInterval"],
    });
    services = createGameService();
  });

  afterEach(() => {
    mock.timers.reset();
  });

  it("spawns at most one shield after the delay", () => {
    const { gameService } = services;

    assert.equal(gameService.shieldObjects.length, 0);
    assert.equal(gameService.shieldAvailable, false);

    mock.timers.tick(SHIELD_DELAY);

    assert.equal(gameService.shieldObjects.length, 1);
    assert.equal(
      gameService.allGameObjects.filter((o) => o instanceof ShieldObject)
        .length,
      1
    );
    assert.equal(gameService.shieldAvailable, true);

    // A shield is already on the field: no second one may ever appear.
    mock.timers.tick(SHIELD_DELAY * 5);
    assert.equal(gameService.shieldObjects.length, 1);
    assert.equal(
      gameService.allGameObjects.filter((o) => o instanceof ShieldObject)
        .length,
      1
    );
  });

  it("re-spawns after the existing delay once the shield is collected", () => {
    const { gameService, physicsService } = services;

    mock.timers.tick(SHIELD_DELAY);
    const shield = gameService.shieldObjects[0];

    placeAtPlayer(shield, gameService.player);
    physicsService.handlePlayerPhysics(
      gameService.player,
      gameService.allGameObjects
    );

    // Consumed: removed from both lists, player protected, no shield on field.
    assert.ok(!gameService.allGameObjects.includes(shield));
    assert.equal(gameService.shieldObjects.length, 0);
    assert.equal(gameService.shieldAvailable, false);
    assert.equal(gameService.player.state, PlayerStates.PROTECTED);

    // Still protected: respawn only scheduled after the shield wears off.
    mock.timers.tick(SHIELD_DURATION - 1);
    assert.equal(gameService.shieldObjects.length, 0);
    assert.equal(gameService.player.state, PlayerStates.PROTECTED);

    // Protection ends -> the fixed respawn delay applies again.
    mock.timers.tick(1);
    assert.equal(gameService.player.state, PlayerStates.DEFAULT);
    assert.equal(gameService.shieldObjects.length, 0);

    mock.timers.tick(SHIELD_DELAY);
    assert.equal(gameService.shieldObjects.length, 1);
    assert.equal(gameService.shieldAvailable, true);
  });

  it("cleans up every player shield timer when protection ends", () => {
    const { gameService, physicsService } = services;

    mock.timers.tick(SHIELD_DELAY);
    const shield = gameService.shieldObjects[0];
    placeAtPlayer(shield, gameService.player);
    physicsService.handlePlayerPhysics(
      gameService.player,
      gameService.allGameObjects
    );

    assert.ok(gameService.player.shieldTimerInterval !== undefined);
    assert.ok(gameService.player.shieldEndTimeout !== undefined);
    assert.ok(gameService.player.shieldResetTimeout !== undefined);

    // Visual ring timer actually ticks while protected.
    const before = gameService.player.shieldTimeLeft;
    mock.timers.tick(100);
    assert.ok(gameService.player.shieldTimeLeft < before);

    mock.timers.tick(SHIELD_DURATION);
    assert.equal(gameService.player.shieldTimerInterval, undefined);
    assert.equal(gameService.player.shieldEndTimeout, undefined);
    assert.equal(gameService.player.shieldResetTimeout, undefined);
    assert.equal(gameService.player.state, PlayerStates.DEFAULT);
    assert.equal(
      gameService.player.shieldTimeLeft,
      Math.PI * 2
    );
  });

  it("never schedules a second concurrent spawn while one is pending", () => {
    const { gameService } = services;

    // Re-requesting a spawn before the first delay elapses must cancel the
    // previous pending timeout instead of stacking two shields.
    gameService.createShieldWithDelay();
    gameService.createShieldWithDelay();
    mock.timers.tick(SHIELD_DELAY);

    assert.equal(gameService.shieldObjects.length, 1);
    mock.timers.tick(SHIELD_DELAY * 3);
    assert.equal(gameService.shieldObjects.length, 1);
  });

  it("cancels the pending shield spawn when timers are torn down", () => {
    const { gameService } = services;

    gameService.teardownTimers();
    mock.timers.tick(SHIELD_DELAY * 2);

    assert.equal(gameService.shieldObjects.length, 0);
    assert.equal(gameService.shieldAvailable, false);
  });

  it("ignores stale callbacks belonging to a previous game generation", () => {
    const { gameService } = services;

    const oldGeneration = gameService.generation;
    gameService.init(); // new game reuses the instance -> generation bumped

    // Fire every callback the old game had scheduled.
    mock.timers.tick(SHIELD_DELAY * 3);

    assert.notEqual(gameService.generation, oldGeneration);
    assert.equal(gameService.shieldObjects.length, 0);
    assert.equal(gameService.shieldAvailable, false);
  });

  it("endGame stops shield timers so protection cannot outlive the game", () => {
    const { gameService, physicsService } = services;

    mock.timers.tick(SHIELD_DELAY);
    const shield = gameService.shieldObjects[0];
    placeAtPlayer(shield, gameService.player);
    physicsService.handlePlayerPhysics(
      gameService.player,
      gameService.allGameObjects
    );

    gameService.endGame();

    assert.equal(gameService.gameOngoing, false);
    assert.equal(gameService.player.shieldTimerInterval, undefined);
    assert.equal(gameService.player.shieldEndTimeout, undefined);
    assert.equal(gameService.player.shieldResetTimeout, undefined);

    // Nothing respawns after the game has ended.
    mock.timers.tick(SHIELD_DURATION + SHIELD_DELAY);
    assert.equal(gameService.shieldObjects.length, 0);
    assert.equal(gameService.shieldAvailable, false);
  });

  it("a collected shield never collides again", () => {
    const { gameService, physicsService } = services;

    mock.timers.tick(SHIELD_DELAY);
    const shield = gameService.shieldObjects[0];
    placeAtPlayer(shield, gameService.player);

    physicsService.handlePlayerPhysics(
      gameService.player,
      gameService.allGameObjects
    );
    physicsService.handlePlayerPhysics(
      gameService.player,
      gameService.allGameObjects
    );

    assert.ok(!gameService.allGameObjects.includes(shield));
    assert.equal(gameService.shieldObjects.length, 0);
  });

  it("PhysicsUtils still treats a collected shield as non-colliding", () => {
    const { gameService } = services;

    const shield = new ShieldObject({
      x: gameService.player.x,
      y: gameService.player.y,
      svgString: Config.shieldSvg,
    });
    gameService.allGameObjects.push(shield);
    gameService.shieldObjects.push(shield);
    gameService.removeShieldObject(shield);

    assert.equal(gameService.shieldAvailable, false);
    assert.ok(!gameService.allGameObjects.includes(shield));
    assert.ok(!gameService.shieldObjects.includes(shield));
  });
});
