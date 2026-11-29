import { describe, it, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";

import { createGameService } from "./helpers/create-services.js";
import { LifeObject } from "../src/game/objects/life-object.js";
import { Config } from "../src/game/configs/game-config.js";
import { PhysicsUtils } from "../src/game/utils/physics-utils.js";

const LIFE_INTERVAL = 3000;

function placeAtPlayer(target, player) {
  target.x = player.x;
  target.y = player.y;
}

describe("Life pickups", () => {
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

  it("spawns pickups only while lives are missing and never beyond the cap", () => {
    const { gameService } = services;

    gameService.player.amountOfLives = Config.maxAmountOfLives - 2;
    mock.timers.tick(LIFE_INTERVAL);

    assert.equal(gameService.lifeObjects.length, 2);
    assert.equal(gameService.allGameObjects.filter((o) => o instanceof LifeObject).length, 2);
    assert.ok(
      gameService.player.amountOfLives + gameService.lifeObjects.length <=
        Config.maxAmountOfLives
    );

    // Next tick: total (lives + pending) is already at the cap -> nothing new.
    mock.timers.tick(LIFE_INTERVAL);
    assert.equal(gameService.lifeObjects.length, 2);
  });

  it("stops spawning once total lives would reach the cap (boundary)", () => {
    const { gameService } = services;

    gameService.player.amountOfLives = Config.maxAmountOfLives - 1;
    mock.timers.tick(LIFE_INTERVAL);

    assert.equal(gameService.lifeObjects.length, 1);

    // Still missing zero effective capacity: further ticks must not add more.
    mock.timers.tick(LIFE_INTERVAL * 3);
    assert.equal(gameService.lifeObjects.length, 1);
    assert.equal(
      gameService.player.amountOfLives + gameService.lifeObjects.length,
      Config.maxAmountOfLives
    );
  });

  it("never spawns while the player is at full lives", () => {
    const { gameService } = services;

    assert.equal(gameService.player.amountOfLives, Config.maxAmountOfLives);
    mock.timers.tick(LIFE_INTERVAL * 5);

    assert.equal(gameService.lifeObjects.length, 0);
    assert.equal(
      gameService.allGameObjects.filter((o) => o instanceof LifeObject).length,
      0
    );
  });

  it("removes a consumed pickup from BOTH lists and grants exactly one life", () => {
    const { gameService, physicsService } = services;

    gameService.player.amountOfLives = 3;
    const life = new LifeObject({
      x: 500,
      y: 500,
      svgString: Config.lifeSvg,
    });
    gameService.allGameObjects.push(life);
    gameService.lifeObjects.push(life);

    placeAtPlayer(life, gameService.player);
    assert.ok(PhysicsUtils.areObjectsColliding(gameService.player, life));

    physicsService.handlePlayerPhysics(
      gameService.player,
      gameService.allGameObjects
    );

    assert.equal(gameService.player.amountOfLives, 4);
    assert.ok(!gameService.lifeObjects.includes(life));
    assert.ok(!gameService.allGameObjects.includes(life));
  });

  it("cannot push lives above the cap even if a pickup existed illegally", () => {
    const { gameService, physicsService } = services;

    gameService.player.amountOfLives = Config.maxAmountOfLives;
    const life = new LifeObject({
      x: 500,
      y: 500,
      svgString: Config.lifeSvg,
    });
    gameService.allGameObjects.push(life);
    gameService.lifeObjects.push(life);

    placeAtPlayer(life, gameService.player);
    physicsService.handlePlayerPhysics(
      gameService.player,
      gameService.allGameObjects
    );

    assert.equal(gameService.player.amountOfLives, Config.maxAmountOfLives);
    assert.ok(!gameService.lifeObjects.includes(life));
    assert.ok(!gameService.allGameObjects.includes(life));
  });

  it("does not delete the wrong element when removing an unknown object", () => {
    const { gameService } = services;

    const lifeA = new LifeObject({ x: 1, y: 1, svgString: Config.lifeSvg });
    const lifeB = new LifeObject({ x: 2, y: 2, svgString: Config.lifeSvg });
    gameService.lifeObjects.push(lifeA, lifeB);
    gameService.allGameObjects.push(lifeA, lifeB);

    // Unknown object: old splice(-1, 1) would have removed lifeB.
    const stranger = new LifeObject({ x: 9, y: 9, svgString: Config.lifeSvg });
    gameService.removeLifeObject(stranger);

    assert.deepEqual(gameService.lifeObjects, [lifeA, lifeB]);
    assert.deepEqual(
      gameService.allGameObjects.filter((o) => o instanceof LifeObject),
      [lifeA, lifeB]
    );
  });

  it("a removed pickup never participates in another collision", () => {
    const { gameService, physicsService } = services;

    gameService.player.amountOfLives = 2;
    const life = new LifeObject({ x: 5, y: 5, svgString: Config.lifeSvg });
    gameService.allGameObjects.push(life);
    gameService.lifeObjects.push(life);

    placeAtPlayer(life, gameService.player);
    physicsService.handlePlayerPhysics(
      gameService.player,
      gameService.allGameObjects
    );
    assert.equal(gameService.player.amountOfLives, 3);

    // Second run over the same lists must not grant another life.
    physicsService.handlePlayerPhysics(
      gameService.player,
      gameService.allGameObjects
    );
    assert.equal(gameService.player.amountOfLives, 3);
    assert.equal(gameService.lifeObjects.length, 0);
  });
});
