import { installBrowserGlobals } from "./browser-globals.js";
import { GameService } from "../../src/game/services/game-service.js";
import { PhysicsService } from "../../src/game/services/physics-service.js";
import { RendererService } from "../../src/game/services/renderer-service.js";

const env = installBrowserGlobals();

// Wires a GameService the same way Game.init() does, minus the enemy balls
// (tests spawn exactly the objects they need).
export function createGameService() {
  const physicsService = new PhysicsService();
  const rendererService = new RendererService(env.ctxStub);
  const gameService = new GameService(physicsService, rendererService);

  gameService.setUpCanvas(env.canvasStub, env.ctxStub);
  gameService.createPlayer(env.canvasStub, physicsService);
  gameService.keepTrackOfTime();
  gameService.createLifeIndicator();
  gameService.createLifeObjectsPeriodically();
  gameService.createShieldWithDelay();
  gameService.handlePhysicsAndPoints();

  return { gameService, physicsService, rendererService, env };
}

export { env };
