import { normalizeMatchConfig } from './MatchSides.js';

export class AppState {
    constructor() {
        this.screen = 'menu';
        this.matchConfig = null;
    }

    navigate(screen) {
        if (!['menu', 'setup', 'game', 'result', 'replay'].includes(screen)) {
            throw new TypeError(`Unknown application screen: ${screen}`);
        }
        this.screen = screen;
        return screen;
    }

    openSetup() { return this.navigate('setup'); }
    openReplay() { return this.navigate('replay'); }

    startMatch(config) {
        this.matchConfig = normalizeMatchConfig(config);
        this.screen = 'game';
        return this.matchConfig;
    }

    returnToMenu() { return this.navigate('menu'); }
}
