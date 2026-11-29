import { describe, it, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";

import "./helpers/browser-globals.js";
import { Game } from "../src/game/core/game.js";
import { Config } from "../src/game/configs/game-config.js";
import { LifeObject } from "../src/game/objects/life-object.js";
import { ShieldObject } from "../src/game/objects/shield-object.js";
import { PlayerStates } from "../src/game/objects/player-states.js";

const LIFE_INTERVAL = 3000;
const SHIELD_DELAY = Config.shieldAppereanceDelay;
const SHIELD_DURATION = Config.shieldDuration;

function countByType(allGameObjects, type) {
  return allGameObjects.filter((o) => o instanceof type).length;
}

describe("Restart lifecycle", () => {
  let originalRandom;

  beforeEach(() => {
    mock.timers.enable({
      apis: ["setTimeout", "setInterval"],
    });
    // Deterministic spawns, far away from the player at (10, 10): no
    // accidental collisions while timers fire.
    originalRandom = Math.random;
    Math.random = () => 0.5;
  });

  afterEach(() => {
    Math.random = originalRandom;
    mock.timers.reset();
  });

  it("wipes every leftover pickup and timer and starts full-life / no-shield", () => {
    const game = new Game(document.querySelector("#canvas"));
    game.startGame();
    const oldService = game.gameService;

    // Let the old game produce a shield and life pickups (player loses a life
    // first so the life interval has capacity to fill).
    mock.timers.tick(SHIELD_DELAY);
    oldService.player.amountOfLives = Config.maxAmountOfLives - 2;
    mock.timers.tick(LIFE_INTERVAL);

    assert.equal(countByType(oldService.allGameObjects, ShieldObject), 1);
    assert.equal(oldService.shieldObjects.length, 1);
    assert.ok(countByType(oldService.allGameObjects, LifeObject) >= 1);
    assert.ok(oldService.lifeObjects.length >= 1);

    // Simulate game over, then the canvas-click restart exactly as the UI does.
    oldService.endGame();
    game.restartGame();

    const newService = game.gameService;
    assert.notEqual(newService, oldService);

    // Fresh state: full lives, no shield, no pickups anywhere.
    assert.equal(newService.gameOngoing, true);
    assert.equal(
      newService.player.amountOfLives,
      Config.defaultAmountOfLives
    );
    assert.equal(newService.player.state, PlayerStates.DEFAULT);
    assert.equal(newService.shieldAvailable, false);
    assert.equal(newService.shieldObjects.length, 0);
    assert.equal(newService.lifeObjects.length, 0);
    assert.equal(countByType(newService.allGameObjects, LifeObject), 0);
    assert.equal(countByType(newService.allGameObjects, ShieldObject), 0);
    assert.equal(newService.points, 0);
    assert.equal(newService.player.shieldTimerInterval, undefined);
    assert.equal(newService.player.shieldEndTimeout, undefined);
    assert.equal(newService.player.shieldResetTimeout, undefined);
    assert.ok(newService.lifeObjectsInterval !== undefined);
    assert.ok(newService.physicsAndPointsInterval !== undefined);

    // Old instance was fully torn down: every timer handle cleared.
    assert.equal(oldService.lifeObjectsInterval, undefined);
    assert.equal(oldService.physicsAndPointsInterval, undefined);
    assert.equal(oldService.shieldSpawnTimeout, undefined);
    assert.equal(oldService.player.shieldTimerInterval, undefined);
    assert.equal(oldService.player.shieldEndTimeout, undefined);
    assert.equal(oldService.player.shieldResetTimeout, undefined);

    // Let ALL old callbacks (shield respawn, life interval, shield wear-off)
    // fire far past their deadlines. Nothing from the old game may mutate
    // the new game. Stop the new game's physics loop first so moving enemy
    // balls cannot randomly damage the player during this long fast-forward.
    clearInterval(newService.physicsAndPointsInterval);
    mock.timers.tick(
      (SHIELD_DURATION + SHIELD_DELAY + LIFE_INTERVAL) * 5
    );

    assert.equal(newService.shieldAvailable, true); // only its own spawn
    assert.equal(newService.shieldObjects.length, 1); // exactly one, own timer
    assert.equal(
      countByType(newService.allGameObjects, ShieldObject),
      1
    );
    assert.equal(
      newService.player.amountOfLives,
      Config.defaultAmountOfLives
    );
    assert.equal(newService.lifeObjects.length, 0);
    assert.equal(newService.player.state, PlayerStates.DEFAULT);
  });

  it("clears an active shield (player timers included) when restarting mid-protection", () => {
    const game = new Game(document.querySelector("#canvas"));
    game.startGame();
    const oldService = game.gameService;

    mock.timers.tick(SHIELD_DELAY);
    const shield = oldService.shieldObjects[0];
    shield.x = oldService.player.x;
    shield.y = oldService.player.y;
    oldService.physicsService.handlePlayerPhysics(
      oldService.player,
      oldService.allGameObjects
    );

    assert.equal(oldService.player.state, PlayerStates.PROTECTED);
    assert.ok(oldService.player.shieldTimerInterval !== undefined);
    assert.ok(oldService.player.shieldEndTimeout !== undefined);

    oldService.endGame();
    game.restartGame();
    const newService = game.gameService;

    // Old player's protection callbacks were cancelled, new player is clean.
    assert.equal(oldService.player.shieldTimerInterval, undefined);
    assert.equal(oldService.player.shieldEndTimeout, undefined);
    assert.equal(newService.player.state, PlayerStates.DEFAULT);
    assert.equal(newService.player.shieldTimerInterval, undefined);
    assert.equal(countByType(newService.allGameObjects, ShieldObject), 0);

    // After the old protection window would have ended, no old callback
    // respawns a shield early into the new game (its own delay still applies).
    // Physics loop is irrelevant to shield scheduling and is stopped to keep
    // the fast-forward deterministic.
    clearInterval(newService.physicsAndPointsInterval);
    mock.timers.tick(SHIELD_DURATION + 1);
    assert.equal(newService.shieldObjects.length, 0);

    mock.timers.tick(SHIELD_DELAY);
    assert.equal(newService.shieldObjects.length, 1);
  });

  it("physics-driven endGame then restart leaves no stale physics ticks", () => {
    const game = new Game(document.querySelector("#canvas"));
    game.startGame();
    const oldService = game.gameService;

    oldService.player.amountOfLives = 1;
    oldService.endGame();

    // processPhysics must no-op once the game has ended.
    oldService.physicsService.processPhysics(oldService.allGameObjects);
    assert.equal(oldService.player.amountOfLives, 1);
    assert.equal(oldService.gameOngoing, false);

    game.restartGame();
    assert.equal(game.gameService.gameOngoing, true);
    assert.equal(
      game.gameService.player.amountOfLives,
      Config.defaultAmountOfLives
    );
  });
});
