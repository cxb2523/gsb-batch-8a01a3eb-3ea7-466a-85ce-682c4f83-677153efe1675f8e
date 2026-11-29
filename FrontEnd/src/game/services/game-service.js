import { Config } from "../configs/game-config.js";
import { GameUtils } from "../utils/game-utils.js";
import { Player } from "../objects/player.js";
import { Ball } from "../objects/ball.js";
import { PlayerStates } from "../objects/player-states.js";
import { LifeObject } from "../objects/life-object.js";
import { ShieldObject } from "../objects/shield-object.js";

export class GameService {
  constructor(physicsService, rendererService) {
    this.physicsService = physicsService;
    this.rendererService = rendererService;
    this.generation = 0;
    this.init();
  }

  handleDependencyInjections() {
    this.physicsService.setGameService(this);
    this.physicsService.setPlayerService(this.playerService);

    this.rendererService.setGameService(this);
  }

  init() {
    this.handleDependencyInjections();

    // Bumped on every (re)initialization. Callbacks scheduled by a previous
    // game capture their generation and refuse to touch a newer game.
    this.generation += 1;

    this.gameOngoing = true;
    this.player = undefined;
    this.shieldAvailable = false;
    this.allGameObjects = [];
    this.lifeObjects = [];
    this.shieldObjects = [];
    this.balls = [];
    this.points = 0;
    this.lifeIndicator = undefined;
    this.gameInitTimeStamp = undefined;
    this.lastTimeBallsAdded = undefined;
    this.loseMessage = undefined;

    this.lifeObjectsInterval = undefined;
    this.physicsAndPointsInterval = undefined;
    this.shieldSpawnTimeout = undefined;
  }

  setUpCanvas(canvas, ctx) {
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
    ctx.font = Config.font;

    window.addEventListener("resize", () => {
      canvas.width = window.innerWidth;
      canvas.height = window.innerHeight;
      ctx.font = Config.font;
    });
  }

  createMoreBalls() {
    let minimalCoordinate = Config.radius * 2;

    for (let i = 0; i < Config.ballsAmount; i++) {
      let x = GameUtils.getRandomInt(minimalCoordinate, window.innerWidth);
      let y = GameUtils.getRandomInt(minimalCoordinate, window.innerHeight);
      let ball = new Ball({
        x: x,
        y: y,
        radius: Config.radius,
        dx: Config.dx,
        dy: Config.dy,
        thickness: Config.thickness,
        strokeColor: Config.colors[0],
      });

      // ball.changeDirectionRandom();
      ball.setRandomColor();
      this.allGameObjects.push(ball);
      this.balls.push(ball);
    }
  }

  createNewBallsPeriodically() {
    if (performance.now() - this.lastTimeBallsAdded >= Config.newBallInterval) {
      if (this.allGameObjects.length < Config.maxBalls) {
        this.createMoreBalls();
      }
      this.lastTimeBallsAdded = performance.now();
    }
  }

  createPlayer(canvas, physics) {
    this.player = new Player({
      x: 10,
      y: 10,
      radius: Config.playerSize,
      thickness: Config.thickness,
      strokeColor: Config.defaultStrokeColor,
      fillColor: Config.defaultFillColor,
      amountOfLives: Config.defaultAmountOfLives,
      state: PlayerStates.DEFAULT,
    });
    this.player.setGameService(this);
    this.allGameObjects.push(this.player);

    let self = this;
    canvas.addEventListener("mousemove", function (event) {
      physics.movePlayer(self.player, event.clientX, event.clientY);
    });
  }

  correctPlayerPosition() {
    if (this.player.x + this.player.radius > window.innerWidth) {
      this.player.x = window.innerWidth - this.player.radius;
    } else if (this.player.y + this.player.radius > window.innerHeight) {
      this.player.y = window.innerHeight - this.player.radius;
    }
  }

  keepTrackOfTime() {
    this.gameInitTimeStamp = performance.now();
    this.lastTimeBallsAdded = performance.now();
  }

  createLifeIndicator() {
    let lifeObject = new LifeObject({
      x: null,
      y: null,
      thickness: 0,
      svgString: Config.lifeSvg,
    });

    this.lifeIndicator = lifeObject;
  }

  handlePhysicsAndPoints() {
    let self = this;
    this.physicsAndPointsInterval = setInterval(() => {
      self.points += 0.4;
      this.physicsService.processPhysics(this.allGameObjects);
    }, 15);
  }

  createLifeObjectsPeriodically() {
    const generation = this.generation;

    this.lifeObjectsInterval = setInterval(() => {
      if (!this.gameOngoing || generation !== this.generation || !this.player) {
        return;
      }

      // Pending pickups may never push total lives above the cap:
      // lives + pending pickups <= maxAmountOfLives.
      const maxNeededAmount =
        Config.maxAmountOfLives -
        this.player.amountOfLives -
        this.lifeObjects.length;

      if (maxNeededAmount <= 0) {
        return;
      }

      const amountToCreate = Math.min(2, maxNeededAmount);

      for (let i = 0; i < amountToCreate; i++) {
        let x = GameUtils.getRandomInt(10, window.innerWidth);
        let y = GameUtils.getRandomInt(10, window.innerHeight);

        let lifeObject = new LifeObject({
          x: x,
          y: y,
          svgString: Config.lifeSvg,
        });

        this.allGameObjects.push(lifeObject);
        this.lifeObjects.push(lifeObject);
      }
    }, 3000);
  }

  // Schedules a shield pickup to appear after the given delay.
  // Re-scheduling cancels any pending spawn so there is at most one shield
  // (on field or pending) at any time.
  createShieldWithDelay(delay = Config.shieldAppereanceDelay) {
    const generation = this.generation;

    clearTimeout(this.shieldSpawnTimeout);
    this.shieldSpawnTimeout = setTimeout(() => {
      this.shieldSpawnTimeout = undefined;

      if (!this.gameOngoing || generation !== this.generation) {
        return;
      }

      this.spawnShieldPickup();
    }, delay);
  }

  spawnShieldPickup() {
    if (
      !this.gameOngoing ||
      this.shieldAvailable ||
      this.shieldObjects.length > 0
    ) {
      return;
    }

    let x = GameUtils.getRandomInt(20, window.innerWidth - 40);
    let y = GameUtils.getRandomInt(20, window.innerHeight - 40);
    let shieldObject = new ShieldObject({
      x: x,
      y: y,
      svgString: Config.shieldSvg,
    });

    this.allGameObjects.push(shieldObject);
    this.shieldObjects.push(shieldObject);
    this.shieldAvailable = true;
  }

  removeGameObject(gameObject, gameObjectsArray) {
    let index = gameObjectsArray.indexOf(gameObject);
    if (index === -1) {
      return;
    }
    gameObjectsArray.splice(index, 1);
  }

  removeLifeObject(lifeObject) {
    this.removeGameObject(lifeObject, this.lifeObjects);
    this.removeGameObject(lifeObject, this.allGameObjects);
  }

  removeShieldObject(shieldObject) {
    this.removeGameObject(shieldObject, this.shieldObjects);
    this.removeGameObject(shieldObject, this.allGameObjects);
    this.shieldAvailable = false;
  }

  removeBall(ball) {
    this.removeGameObject(ball, this.balls);
    this.removeGameObject(ball, this.allGameObjects);
  }

  teardownTimers() {
    clearInterval(this.lifeObjectsInterval);
    clearInterval(this.physicsAndPointsInterval);
    clearTimeout(this.shieldSpawnTimeout);

    this.lifeObjectsInterval = undefined;
    this.physicsAndPointsInterval = undefined;
    this.shieldSpawnTimeout = undefined;
  }

  // Full reset used before starting a new game on the same instance:
  // stops every timer (including the player's shield timers), drops every
  // leftover pickup and restores the no-shield / zero-points state.
  restoreDefaultState() {
    this.teardownTimers();

    if (this.player) {
      this.player.clearShieldTimers();
    }

    this.allGameObjects = [];
    this.lifeObjects = [];
    this.shieldObjects = [];
    this.balls = [];
    this.points = 0;
    this.shieldAvailable = false;
    this.lifeIndicator = undefined;
    this.loseMessage = undefined;
    this.gameOngoing = true;
  }

  endGame() {
    this.teardownTimers();

    if (this.player) {
      this.player.clearShieldTimers();
    }

    this.gameOngoing = false;
    this.loseMessage = `LOL, only ${Math.ceil(this.points)} points?`;
  }
}
