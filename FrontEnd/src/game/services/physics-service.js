import { Ball } from "../objects/ball.js";
import { Player } from "../objects/player.js";
import { LifeObject } from "../objects/life-object.js";
import { ShieldObject } from "../objects/shield-object.js";
import { PlayerStates } from "../objects/player-states.js";
import { PhysicsUtils } from "../utils/physics-utils.js";
import { Config } from "../configs/game-config.js";

export class PhysicsService {
  constructor() {
    this.playerService = null;
    this.gameService = null;
  }

  setGameService(gameService) {
    this.gameService = gameService;
  }

  setPlayerService(playerService) {
    this.playerService = playerService;
  }

  movePlayer(player, x, y) {
    if (
      x <= player.radius ||
      x >= window.innerWidth - player.radius ||
      y <= player.radius ||
      y >= window.innerHeight - player.radius
    ) {
      return;
    }
    player.x = x;
    player.y = y;
  }

  moveBall(ball) {
    if (ball instanceof Ball) {
      ball.x += ball.dx;
      ball.y += ball.dy;
    }
  }

  detectWallCollisions(ball) {
    let rightEdgePos = ball.x + ball.radius;
    let bottomEdgePos = ball.y + ball.radius;
    let changeColor = false;

    if (ball.x < ball.radius) {
      ball.x = ball.radius;
      ball.dx *= -1;
      changeColor = true;
    } else if (rightEdgePos > window.innerWidth) {
      ball.x = window.innerWidth - ball.radius;
      ball.dx *= -1;
      changeColor = true;
    }

    if (ball.y < ball.radius) {
      ball.y = ball.radius;
      ball.dy *= -1;
      changeColor = true;
    } else if (bottomEdgePos > window.innerHeight) {
      ball.y = window.innerHeight - ball.radius;
      ball.dy *= -1;
      changeColor = true;
    }

    if (ball instanceof Ball && changeColor) {
      ball.changeColor();
    }
  }

  handleBallPhysics(ball, balls) {
    this.moveBall(ball);
    this.detectWallCollisions(ball);

    for (let otherBall of balls) {
      if (otherBall instanceof Ball) {
        if (PhysicsUtils.areObjectsColliding(ball, otherBall)) {
          PhysicsUtils.correctIfBallsOverlap(ball, otherBall);
          PhysicsUtils.calculateNewBallSpeeds(ball, otherBall);
          ball.changeColor();
        }
      }
    }
  }

  handleLifeObjectCollision(player, lifeObject) {
    // Defensive clamp: a life can never push total lives above the cap even
    // if the spawn-time invariant was somehow violated.
    if (player.amountOfLives < Config.maxAmountOfLives) {
      player.amountOfLives += 1;
    }

    // A consumed pickup must disappear from both the global object list and
    // its category list, so it can never be rendered or collided with again.
    this.gameService.removeLifeObject(lifeObject);
  }

  handleShieldObjectCollison(player, shieldObject) {
    this.gameService.removeShieldObject(shieldObject);

    player.handleShieldTimer();
    player.changeStateToProtected(player);
  }

  handlePlayerPhysics(player, gameObjects) {
    // Iterate over a snapshot: collision handlers splice the live arrays, and
    // mutating an array during for-of iteration would skip objects or process
    // already-removed ones.
    const snapshot = [...gameObjects];

    for (let gameObject of snapshot) {
      if (!gameObjects.includes(gameObject)) {
        continue;
      }

      if (!PhysicsUtils.areObjectsColliding(player, gameObject)) continue;

      if (gameObject instanceof LifeObject) {
        this.handleLifeObjectCollision(player, gameObject);
        return;
      }

      if (gameObject instanceof ShieldObject) {
        this.handleShieldObjectCollison(player, gameObject);
        return;
      }

      if (player.state == PlayerStates.DEFAULT) {
        player.amountOfLives -= 1;
      }

      if (player.amountOfLives < 1) {
        this.gameService.endGame();
        return;
      }

      // Player hit an enemy ball: drop it from both the global and the
      // category lists so a destroyed ball never updates or renders again.
      if (gameObject instanceof Ball) {
        this.gameService.removeBall(gameObject);
      } else {
        this.gameService.removeGameObject(
          gameObject,
          this.gameService.allGameObjects
        );
      }
    }
  }

  processPhysics(gameObjects) {
    if (!this.gameService.gameOngoing) {
      return;
    }

    for (let gameObject of gameObjects) {
      if (gameObject instanceof Player) {
        this.handlePlayerPhysics(this.gameService.player, gameObjects);
      } else if (gameObject instanceof Ball) {
        this.handleBallPhysics(gameObject, gameObjects);
      }
    }
  }
}
