import { GameObject } from "./game-object.js";
import { PlayerStates } from "./player-states.js";
import { Config } from "../configs/game-config.js";

export class Player extends GameObject {
  constructor({
    x,
    y,
    radius,
    thickness,
    strokeColor,
    fillColor,
    amountOfLives,
  } = {}) {
    super({ x, y });
    this.gameService = null;
    this.radius = radius;
    this.thickness = thickness;
    this.amountOfLives = amountOfLives;
    this.strokeColor = strokeColor;
    this.fillColor = fillColor;
    this.state = PlayerStates.DEFAULT;

    this.shieldTimeLeft = Math.PI * 2;
    this.shieldTimerInterval = undefined;
    this.shieldResetTimeout = undefined;
    this.shieldEndTimeout = undefined;
  }

  setGameService(gameService) {
    this.gameService = gameService;
  }

  changeStateToProtected(player) {
    if (player instanceof Player) {
      player.state = PlayerStates.PROTECTED;
      this.strokeColor = "#359be9";
      this.fillColor = "#359be9";

      const generation = this.gameService.generation;

      this.shieldEndTimeout = setTimeout(() => {
        this.shieldEndTimeout = undefined;
        clearInterval(this.shieldTimerInterval);
        this.shieldTimerInterval = undefined;
        this.resetShieldVisualState();

        // A timer from a previous game must never affect the new game.
        if (
          this.gameService &&
          this.gameService.gameOngoing &&
          this.gameService.generation === generation
        ) {
          this.gameService.createShieldWithDelay();
        }
      }, Config.shieldDuration);
    }
  }

  handleShieldTimer() {
    this.clearShieldTimers();

    let self = this;
    this.shieldTimerInterval = setInterval(function () {
      self.shieldTimeLeft = self.shieldTimeLeft - 0.2129;
    }, 100);

    this.shieldResetTimeout = setTimeout(() => {
      this.shieldResetTimeout = undefined;
      this.shieldTimeLeft = Math.PI * 2;
    }, Config.shieldDuration + 10);
  }

  resetShieldVisualState() {
    this.state = PlayerStates.DEFAULT;
    this.strokeColor = Config.defaultStrokeColor;
    this.fillColor = Config.defaultFillColor;
    this.shieldTimeLeft = Math.PI * 2;
  }

  // Stops every timer created while a shield was active. Safe to call
  // repeatedly and safe when no shield timers exist (fresh player / restart).
  clearShieldTimers() {
    clearInterval(this.shieldTimerInterval);
    clearTimeout(this.shieldResetTimeout);
    clearTimeout(this.shieldEndTimeout);

    this.shieldTimerInterval = undefined;
    this.shieldResetTimeout = undefined;
    this.shieldEndTimeout = undefined;

    this.state = PlayerStates.DEFAULT;
    this.strokeColor = Config.defaultStrokeColor;
    this.fillColor = Config.defaultFillColor;
    this.shieldTimeLeft = Math.PI * 2;
  }

  isEqual(otherObject) {
    if (this == otherObject) {
      return true;
    } else {
      return false;
    }
  }
}
