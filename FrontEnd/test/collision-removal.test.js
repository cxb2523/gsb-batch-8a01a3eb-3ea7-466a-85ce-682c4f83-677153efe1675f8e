import { describe, it, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";

import { createGameService } from "./helpers/create-services.js";
import { Ball } from "../src/game/objects/ball.js";
import { PlayerStates } from "../src/game/objects/player-states.js";
import { Config } from "../src/game/configs/game-config.js";

function spawnBallAtPlayer(gameService) {
  const ball = new Ball({
    x: gameService.player.x,
    y: gameService.player.y,
    radius: Config.radius,
    dx: Config.dx,
    dy: Config.dy,
    thickness: Config.thickness,
    strokeColor: Config.colors[0],
  });
  gameService.allGameObjects.push(ball);
  gameService.balls.push(ball);
  return ball;
}

describe("Collision removal consistency", () => {
  let services;

  beforeEach(() => {
    mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
    services = createGameService();
  });

  afterEach(() => {
    mock.timers.reset();
  });

  it("an unprotected hit costs a life and removes the ball from both lists", () => {
    const { gameService, physicsService } = services;
    const ball = spawnBallAtPlayer(gameService);
    const livesBefore = gameService.player.amountOfLives;

    physicsService.handlePlayerPhysics(
      gameService.player,
      gameService.allGameObjects
    );

    assert.equal(gameService.player.amountOfLives, livesBefore - 1);
    assert.ok(!gameService.balls.includes(ball));
    assert.ok(!gameService.allGameObjects.includes(ball));
  });

  it("a protected hit pops the ball from both lists without costing a life", () => {
    const { gameService, physicsService } = services;
    gameService.player.state = PlayerStates.PROTECTED;
    const ball = spawnBallAtPlayer(gameService);
    const livesBefore = gameService.player.amountOfLives;

    physicsService.handlePlayerPhysics(
      gameService.player,
      gameService.allGameObjects
    );

    assert.equal(gameService.player.amountOfLives, livesBefore);
    assert.ok(!gameService.balls.includes(ball));
    assert.ok(!gameService.allGameObjects.includes(ball));
    assert.equal(gameService.balls.length, 0);
  });

  it("the last life triggers endGame and stops the game", () => {
    const { gameService, physicsService } = services;
    gameService.player.amountOfLives = 1;
    spawnBallAtPlayer(gameService);

    physicsService.handlePlayerPhysics(
      gameService.player,
      gameService.allGameObjects
    );

    assert.equal(gameService.gameOngoing, false);
    assert.equal(gameService.player.amountOfLives, 0);
  });
});
