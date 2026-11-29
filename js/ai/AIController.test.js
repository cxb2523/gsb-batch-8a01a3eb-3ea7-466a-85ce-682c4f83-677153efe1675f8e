import test from 'node:test';
import assert from 'node:assert/strict';
import { GameState } from '../game/GameState.js';
import { AIController } from './AIController.js';
import { RuleEngine } from '../game/RuleEngine.js';

const centers = Array.from({ length: 6 }, (_, i) => [i * 10, 0]);
const line = { 1: [2], 2: [1, 3], 3: [2, 4], 4: [3, 5], 5: [4, 6], 6: [5] };

function snapshot(game, redBaseId, blueBaseId) {
    return { ...game.toJSON(), redBaseId, blueBaseId };
}

test('AI reconstructs a game snapshot and returns a legal move', () => {
    const game = new GameState();
    game.currentTurn = 'blue';
    game.addNode(null, 0, 0, 1, 'red');
    const blueRoot = game.addNode(null, 0, 0, 3, 'blue');
    const ai = new AIController('hard', line, centers);
    const move = ai.getBestMove(snapshot(game, 1, 3), 'blue');
    assert.ok(move);
    assert.equal(move.parentNodeId, blueRoot.id);
    assert.ok([2, 4, 5].includes(move.targetAreaId));
});

test('root first branch can target map areas without a direct adjacency entry', () => {
    const game = new GameState();
    game.currentTurn = 'blue';
    game.addNode(null, 0, 0, 3, 'red');
    const blueRoot = game.addNode(null, 0, 0, 1, 'blue');
    const ai = new AIController('hard', { 1: [2, 3], 2: [1] }, centers.slice(0, 3));
    const move = ai.getBestMove(snapshot(game, 3, 1), 'blue');
    assert.ok(move);
    assert.equal(move.parentNodeId, blueRoot.id);
    assert.equal(move.targetAreaId, 3);
});

test('all difficulties take an immediate legal winning move', () => {
    for (const difficulty of ['beginner', 'easy', 'medium', 'advanced', 'hard', 'expert']) {
        const game = new GameState();
        game.currentTurn = 'blue';
        game.addNode(null, 0, 0, 6, 'red');
        const blueRoot = game.addNode(null, 0, 0, 5, 'blue');
        const ai = new AIController(difficulty, line, centers);
        const move = ai.getBestMove(snapshot(game, 6, 1), 'blue');
        assert.equal(move.parentNodeId, blueRoot.id);
        assert.equal(move.targetAreaId, 6);
    }
});

test('AI values moves that reduce the legal route distance to the enemy base', () => {
    const game = new GameState();
    game.currentTurn = 'blue';
    game.addNode(null, 0, 0, 6, 'red');
    const blueRoot = game.addNode(null, 0, 0, 1, 'blue');
    const ai = new AIController('hard', line, centers);
    const move = ai.getBestMove(snapshot(game, 6, 1), 'blue');
    assert.equal(move.parentNodeId, blueRoot.id);
    assert.equal(move.targetAreaId, 2);
});

test('AI rejects an unsupported player side and invalid difficulty', () => {
    const game = new GameState();
    game.addNode(null, 0, 0, 1, 'red');
    assert.throws(() => new AIController('extreme', line, centers), /难度无效/);
    const ai = new AIController('hard', line, centers);
    assert.throws(() => ai.getBestMove(snapshot(game, 1, 2), 'green'), /玩家阵营无效/);
});


test('all six difficulty levels only return moves accepted by RuleEngine', () => {
    for (const difficulty of ['beginner', 'easy', 'medium', 'advanced', 'hard', 'expert']) {
        const game = new GameState();
        game.currentTurn = 'blue';
        game.addNode(null, 0, 0, 6, 'red');
        const blueRoot = game.addNode(null, 0, 0, 1, 'blue');
        const ai = new AIController(difficulty, line, centers);
        const move = ai.getBestMove(snapshot(game, 6, 1), 'blue');
        assert.ok(move, `${difficulty} should find a legal move`);
        assert.equal(move.parentNodeId, blueRoot.id);
        const restored = GameState.fromJSON(game.toJSON());
        restored.currentTurn = 'blue';
        const parent = restored.getNode(move.parentNodeId);
        const validation = new RuleEngine({ adjacency: line }).canGrow(restored, parent, move.targetAreaId, {
            ownBaseId: 1, enemyBaseId: 6
        });
        assert.equal(validation.allowed, true, `${difficulty} returned an illegal target: ${validation.reason}`);
    }
});

test('all AI difficulties reject a fortress as the only possible attack target', () => {
    const adjacency = {
        1: [2], 2: [1, 3, 4, 5, 6],
        3: [2], 4: [2], 5: [2], 6: [2]
    };
    for (const difficulty of ['beginner', 'easy', 'medium', 'advanced', 'hard', 'expert']) {
        const game = new GameState();
        game.currentTurn = 'blue';
        const blueRoot = game.addNode(null, 0, 0, 1, 'blue');
        game.currentTurn = 'red';
        const redRoot = game.addNode(null, 0, 0, 6, 'red');
        const fortress = game.addNode(redRoot.id, 0, 0, 2, 'red');
        game.addNode(fortress.id, 0, 0, 3, 'red');
        game.addNode(fortress.id, 0, 0, 4, 'red');
        game.addNode(fortress.id, 0, 0, 5, 'red');
        game.currentTurn = 'blue';

        const ai = new AIController(difficulty, adjacency, centers);
        assert.equal(ai.getBestMove(snapshot(game, 6, 1), 'blue'), null, difficulty);
        assert.equal(ai._simulateMove(game, {
            parentNodeId: blueRoot.id,
            targetAreaId: 2,
            x: 10,
            y: 0,
            attacks: true
        }, 'blue', { red: 6, blue: 1 }), null);
    }
});

test('AI returns null when every owned growth parent is frozen', () => {
    const game = new GameState();
    game.currentTurn = 'blue';
    game.addNode(null, 0, 0, 6, 'red');
    const root = game.addNode(null, 0, 0, 1, 'blue');
    root.isFrozen = true;
    const ai = new AIController('hard', line, centers);
    assert.equal(ai.getBestMove(snapshot(game, 6, 1), 'blue'), null);
});

test('generated legal moves are not revalidated during simulation, while external moves remain validated', () => {
    const game = new GameState();
    game.currentTurn = 'blue';
    const redRoot = game.addNode(null, 0, 0, 6, 'red');
    const blueRoot = game.addNode(null, 0, 0, 1, 'blue');
    const ai = new AIController('hard', line, centers);
    const bases = { red: 6, blue: 1 };

    const originalCanGrow = ai.ruleEngine.canGrow.bind(ai.ruleEngine);
    let validationCalls = 0;
    ai.ruleEngine.canGrow = (...args) => {
        validationCalls++;
        return originalCanGrow(...args);
    };

    const generated = ai._generateMoves(game, 'blue', bases);
    assert.ok(generated.length > 0);
    const callsAfterGeneration = validationCalls;
    const legalMove = generated[0];
    const simulated = ai._simulateMove(game, legalMove, 'blue', bases, { alreadyValidated: true });
    assert.ok(simulated);
    assert.equal(validationCalls, callsAfterGeneration,
        'a move returned by _generateMoves must not repeat RuleEngine validation');

    const invalidMove = {
        parentNodeId: blueRoot.id,
        targetAreaId: 1,
        x: centers[0][0],
        y: centers[0][1]
    };
    assert.equal(ai._simulateMove(game, invalidMove, 'blue', bases), null);
    assert.ok(validationCalls > callsAfterGeneration,
        'untrusted/external moves must still go through RuleEngine validation');
    assert.equal(redRoot.areaId, 6);
});

test('AI combat simulation preserves defender freeze until the defender completes its turn', () => {
    const adjacency = {
        1: [2, 6], 2: [1, 3], 3: [2, 4], 4: [3, 5],
        5: [4, 6, 7], 6: [1, 5], 7: [5]
    };
    const game = new GameState();
    game.currentTurn = 'red';
    const redRoot = game.addNode(null, 0, 0, 1, 'red');
    game.currentTurn = 'blue';
    const blueRoot = game.addNode(null, 0, 0, 4, 'blue');
    const branch = game.addNode(blueRoot.id, 0, 0, 5, 'blue');
    game.addNode(branch.id, 0, 0, 7, 'blue');
    game.addNode(branch.id, 0, 0, 6, 'blue');
    game.currentTurn = 'red';
    const ai = new AIController('hard', adjacency, centers);
    const next = ai._simulateMove(game, {
        parentNodeId: redRoot.id, targetAreaId: 6, x: 50, y: 0, attacks: true
    }, 'red', { red: 1, blue: 4 });
    assert.ok(next);
    assert.equal(next.currentTurn, 'blue');
    assert.equal(next.getNode(branch.id).isFrozen, true);
    assert.equal(next.getAliveNodesByOwner('blue').some(node => node.areaId === 6), false);
});


test('AI prioritizes a legal move that removes an immediate enemy base threat', () => {
    const adjacency = {
        1: [4], 2: [3], 3: [2, 4], 4: [1, 3, 6], 5: [6], 6: [4, 5]
    };
    const game = new GameState();
    game.currentTurn = 'red';
    const redRoot = game.addNode(null, 0, 0, 2, 'red');
    const redLeaf = game.addNode(redRoot.id, 20, 0, 3, 'red');
    game.currentTurn = 'blue';
    const blueRoot = game.addNode(null, 60, 0, 6, 'blue');
    game.addNode(blueRoot.id, 40, 0, 4, 'blue');
    game.currentTurn = 'red';

    const ai = new AIController('hard', adjacency, centers);
    const move = ai.getBestMove(snapshot(game, 1, 6), 'red');
    assert.ok(move);
    assert.equal(move.parentNodeId, redLeaf.id);
    assert.equal(move.targetAreaId, 4);
});


test('expert difficulty is accepted and returns a RuleEngine-legal move', () => {
    const game = new GameState();
    game.currentTurn = 'blue';
    game.addNode(null, 0, 0, 6, 'red');
    const blueRoot = game.addNode(null, 0, 0, 1, 'blue');
    const ai = new AIController('expert', line, centers);
    const move = ai.getBestMove(snapshot(game, 6, 1), 'blue');
    assert.ok(move);
    assert.equal(move.parentNodeId, blueRoot.id);
    const restored = GameState.fromJSON(game.toJSON());
    restored.currentTurn = 'blue';
    const validation = new RuleEngine({ adjacency: line }).canGrow(
        restored, restored.getNode(move.parentNodeId), move.targetAreaId,
        { ownBaseId: 1, enemyBaseId: 6 }
    );
    assert.equal(validation.allowed, true);
});

test('all difficulty profiles share evaluation weights and vary only by search budget', async () => {
    const { getDifficultyProfile, DIFFICULTY_LEVELS } = await import('./DifficultyProfiles.js');
    assert.deepEqual(DIFFICULTY_LEVELS, ['beginner', 'easy', 'medium', 'advanced', 'hard', 'expert']);
    const profiles = DIFFICULTY_LEVELS.map(getDifficultyProfile);
    const weightKeys = [
        'progressWeight', 'attackWeight', 'rootAttackWeight',
        'expansionWeight', 'safetyWeight', 'structureWeight', 'branchingWeight',
        'rootSafetyWeight', 'rootChainRiskWeight', 'softDistanceWeight',
        'growthHeadroomWeight', 'baseThreatWeight', 'siegePreparationWeight',
        'siegeFortressWeight'
    ];
    const baselineWeights = Object.fromEntries(weightKeys.map(key => [key, profiles[0][key]]));
    for (const profile of profiles) {
        assert.deepEqual(
            Object.fromEntries(weightKeys.map(key => [key, profile[key]])),
            baselineWeights
        );
        assert.ok(profile.maxDepth > 0);
        assert.ok(profile.searchBudgetMs > 0);
        assert.ok(profile.maxNodes > 0);
        assert.equal('selection' in profile, false);
        assert.equal('searchWidth' in profile, false);
    }
    for (let index = 1; index < profiles.length; index++) {
        assert.ok(profiles[index].maxDepth > profiles[index - 1].maxDepth);
        assert.ok(profiles[index].searchBudgetMs > profiles[index - 1].searchBudgetMs);
        assert.ok(profiles[index].maxNodes > profiles[index - 1].maxNodes);
    }
    assert.deepEqual(
        DIFFICULTY_LEVELS.map(getDifficultyProfile).map(profile => profile.label),
        ['入门', '简单', '普通', '进阶', '困难', '专家']
    );
    assert.throws(() => getDifficultyProfile('unknown'), /难度无效/);
});


test('all six difficulties configure bounded iterative search', async () => {
    const { getDifficultyProfile } = await import('./DifficultyProfiles.js');
    const expectedDepths = [1, 2, 4, 5, 9, 10];
    const profiles = ['beginner', 'easy', 'medium', 'advanced', 'hard', 'expert']
        .map(getDifficultyProfile);

    assert.deepEqual(profiles.map(profile => profile.maxDepth), expectedDepths);
    for (let index = 0; index < profiles.length; index++) {
        assert.ok(profiles[index].searchBudgetMs > 0);
        assert.ok(profiles[index].maxNodes > 0);
        if (index > 0) {
            assert.ok(profiles[index].searchBudgetMs > profiles[index - 1].searchBudgetMs);
            assert.ok(profiles[index].maxNodes > profiles[index - 1].maxNodes);
        }
    }
});


test('multi-source base-distance search respects occupied blockers and caches position queries', () => {
    const adjacency = {
        1: [2], 2: [1, 3], 3: [2, 4], 4: [3, 5],
        5: [4, 6], 6: [5, 7], 7: [6]
    };
    const game = new GameState();
    game.currentTurn = 'red';
    game.addNode(null, 0, 0, 1, 'red');
    game.addNode(null, 0, 0, 5, 'red');
    game.currentTurn = 'blue';
    game.addNode(null, 0, 0, 3, 'blue');

    const ai = new AIController('hard', adjacency, centers);
    assert.equal(ai._distanceToBase(game, 'red', 7), 2);
    const cachedPosition = ai.distanceCache.get(game);
    assert.ok(cachedPosition instanceof Map);
    assert.equal(cachedPosition.get('red:7'), 2);
    assert.equal(ai._distanceToBase(game, 'red', 7), 2);
    assert.equal(cachedPosition.size, 1);
});


test('GameState.clone creates an independent state without changing serialized data', () => {
    const game = new GameState();
    game.currentTurn = 'red';
    const root = game.addNode(null, 0, 0, 1, 'red');
    const child = game.addNode(root.id, 10, 0, 2, 'red');
    child.isFrozen = true;
    const before = game.toJSON();

    const clone = game.clone();
    assert.deepEqual(clone.toJSON(), before);
    assert.notEqual(clone, game);
    assert.notEqual(clone.nodes[0], game.nodes[0]);
    assert.notEqual(clone.nodes[0].childrenIds, game.nodes[0].childrenIds);

    clone.getNode(root.id).childrenIds.push(99);
    clone.getNode(child.id).isFrozen = false;
    clone.currentTurn = 'blue';
    assert.deepEqual(game.toJSON(), before);
});


test('search reuses prepared root states and orders opponent replies by their own value', () => {
    const ai = new AIController('hard', line, centers);
    const root = {
        currentTurn: 'blue',
        isGameOver: false,
        toJSON() {
            return { currentTurn: this.currentTurn, lastMove: this.lastMove ?? null };
        }
    };
    const scoredStates = [];
    const rootChildScores = [];
    const searchedReplies = [];
    let rootSimulations = 0;
    let rootChild = null;
    let rootChildKeySerializations = 0;

    ai._generateMoves = (state, side) => side === 'red'
        ? [{ targetAreaId: 5 }, { targetAreaId: 4 }]
        : [];
    ai._simulateMove = (state, move, side) => {
        if (state === root) rootSimulations++;
        const next = {
            currentTurn: side === 'red' ? 'blue' : 'red',
            isGameOver: false,
            lastMove: move.targetAreaId,
            toJSON() {
                if (next === rootChild) rootChildKeySerializations++;
                return { currentTurn: this.currentTurn, lastMove: this.lastMove ?? null };
            }
        };
        if (state === root) rootChild = next;
        return next;
    };
    ai._scoreMove = (state, move, side, bases, next) => {
        scoredStates.push(state);
        if (state === rootChild) rootChildScores.push(state);
        assert.ok(next, 'move ordering should score the already prepared child state');
        return move.targetAreaId;
    };
    ai._simulatePass = (state, side) => ({
        ...state,
        currentTurn: side === 'red' ? 'blue' : 'red',
        toJSON() {
            return { currentTurn: this.currentTurn, lastMove: this.lastMove ?? null };
        }
    });
    ai._evaluateState = state => {
        if (state.currentTurn === 'blue' && state.lastMove !== 2) {
            searchedReplies.push(state.lastMove);
        }
        return state.lastMove || 0;
    };

    ai._search(root, [
        { parentNodeId: 1, targetAreaId: 2, x: 0, y: 0, score: 10 }
    ], 'blue', { red: 6, blue: 1 });

    assert.equal(rootSimulations, 1, 'root child state should be prepared once and reused across depths');
    assert.equal(rootChildKeySerializations, 1,
        'an immutable root child position key should be serialized only once');
    assert.equal(scoredStates.includes(root), false, 'root actions should not be rescored');
    assert.equal(rootChildScores.length, 2,
        'the reused root child should not have its internal move ordering recomputed at every depth');
    assert.ok(searchedReplies.length >= 1);
    assert.equal(searchedReplies[0], 5,
        'the opponent-favorable reply must be traversed first at a minimizing node');
});


test('AI decision explanation reports measurable route and search evidence', () => {
    const game = new GameState();
    game.currentTurn = 'blue';
    game.addNode(null, 0, 0, 6, 'red');
    const blueRoot = game.addNode(null, 0, 0, 1, 'blue');
    const ai = new AIController('hard', line, centers);
    const progress = [];
    ai.onProgress = snapshot => progress.push(snapshot);

    const move = ai.getBestMove(snapshot(game, 6, 1), 'blue');
    assert.ok(move);
    assert.equal(move.parentNodeId, blueRoot.id);
    assert.equal(ai.lastDecisionExplanation.title, 'AI 行动分析');
    assert.ok(ai.lastDecisionExplanation.details.some(detail => detail.includes('图论距离')));
    assert.ok(ai.lastDecisionExplanation.search.completedDepth > 0);
    assert.ok(ai.lastDecisionExplanation.search.nodes > 0);
    assert.ok(ai.lastDecisionExplanation.search.rootEvaluations > 0);
    assert.equal(ai.lastDecisionExplanation.search.decisionReason, 'search-selection');
    assert.ok(ai.lastSearchStats.preparationMs >= 0);
    assert.ok(ai.lastSearchStats.totalMs >= ai.lastSearchStats.preparationMs);
    assert.ok(ai.lastSearchStats.totalWorkUnits <= ai.profile.maxNodes,
        'preparation, tactical analysis, and general search must share one decision work budget');
    assert.equal(ai.lastSearchStats.deadlineMs, ai.profile.searchBudgetMs);
    assert.equal(ai.lastSearchStats.targetLatencyExceeded,
        ai.lastSearchStats.totalMs > ai.profile.searchBudgetMs);
    assert.equal(ai.lastSearchStats.deadlineExceeded,
        ai.lastSearchStats.targetLatencyExceeded);
    assert.ok(ai.lastSearchStats.completedDepth >= 1);
    assert.ok(progress.some(item => item.phase === 'evaluating'));
    assert.ok(progress.some(item => item.phase === 'search'));
    assert.equal(progress.at(-1).phase, 'complete');
});

test('AI explains an immediate win as a verified tactical result', () => {
    const game = new GameState();
    game.currentTurn = 'blue';
    const blueRoot = game.addNode(null, 0, 0, 5, 'blue');
    game.addNode(null, 0, 0, 6, 'red');
    const ai = new AIController('easy', line, centers);
    const move = ai.getBestMove(snapshot(game, 6, 1), 'blue');
    assert.equal(move.parentNodeId, blueRoot.id);
    assert.equal(move.targetAreaId, 6);
    assert.match(ai.lastDecisionExplanation.summary, /立即获胜/);
    assert.equal(ai.lastSearchStats.completedDepth, 0);
    assert.ok(ai.lastSearchStats.preparationMs >= 0);
    assert.ok(ai.lastSearchStats.totalMs >= ai.lastSearchStats.preparationMs);
});


test('AI excludes an already-grown root while retaining unused roots as growth candidates', () => {
    const game = new GameState();
    game.currentTurn = 'blue';

    const usedRoot = game.addNode(null, 0, 0, 1, 'blue');
    const unusedRootA = game.addNode(null, 0, 0, 3, 'blue');
    const unusedRootB = game.addNode(null, 0, 0, 5, 'blue');
    game.addNode(usedRoot.id, 10, 0, 2, 'blue');

    assert.equal(usedRoot.hasUsedRootGrowth, true);
    assert.equal(unusedRootA.hasUsedRootGrowth, false);
    assert.equal(unusedRootB.hasUsedRootGrowth, false);

    const ai = new AIController('hard', line, centers);
    const moves = ai._generateMoves(game, 'blue', { red: 6, blue: 1 });
    const parentIds = new Set(moves.map(move => move.parentNodeId));

    assert.equal(parentIds.has(usedRoot.id), false,
        'an already-grown root with a surviving child must never be selected again');
    assert.equal(parentIds.has(unusedRootA.id), true,
        'an unused root must remain eligible for its first growth');
    assert.equal(parentIds.has(unusedRootB.id), true,
        'another unused root must remain eligible for its first growth');
});

test('AI never generates a second root branch after the original branch is destroyed', () => {
    const game = new GameState();
    game.currentTurn = 'blue';
    const root = game.addNode(null, 0, 0, 1, 'blue');
    const firstBranch = game.addNode(root.id, 10, 0, 2, 'blue');
    game.deleteNodes([firstBranch.id]);
    assert.deepEqual(root.childrenIds, []);
    assert.equal(root.hasUsedRootGrowth, true);

    const ai = new AIController('hard', line, centers);
    assert.deepEqual(ai._generateMoves(game, 'blue', { red: 6, blue: 1 }), []);
    assert.equal(ai.getBestMove(snapshot(game, 6, 1), 'blue'), null);
});


test('deep search receives every legal root candidate without a static width cutoff', () => {
    const ai = new AIController('hard', line, centers);
    const game = new GameState();
    game.currentTurn = 'red';
    game.addNode(null, 0, 0, 1, 'red');
    const candidates = Array.from({ length: 14 }, (_, index) => ({
        parentNodeId: 1,
        targetAreaId: index + 2,
        x: index * 10,
        y: 0,
        score: 100 - index,
        _nextState: {}
    }));
    let receivedMoves = null;
    ai.searchEngine.search = options => {
        receivedMoves = options.rootMoves;
        return {
            move: options.rootMoves[0],
            value: 0,
            completedDepth: 0,
            nodes: 0,
            cutoffs: 0,
            transpositionHits: 0,
            elapsedMs: 0
        };
    };

    ai._search(game, candidates, 'red', { red: 1, blue: 50 });
    assert.equal(receivedMoves.length, candidates.length);
    assert.deepEqual(receivedMoves, candidates);
});


test('all six difficulties execute the shared search pipeline on non-terminal positions', () => {
    for (const difficulty of ['beginner', 'easy', 'medium', 'advanced', 'hard', 'expert']) {
        const game = new GameState();
        game.currentTurn = 'blue';
        game.addNode(null, 0, 0, 6, 'red');
        game.addNode(null, 0, 0, 1, 'blue');
        const ai = new AIController(difficulty, line, centers);
        const move = ai.getBestMove(snapshot(game, 6, 1), 'blue');

        assert.ok(move, `${difficulty} should return a legal move`);
        assert.ok(ai.lastSearchStats, `${difficulty} should use SearchEngine`);
        assert.ok(ai.lastSearchStats.completedDepth >= 1,
            `${difficulty} should complete at least one search iteration`);
    }
});


test('AIController rejects adapters that do not satisfy the game-mode contract', () => {
    assert.throws(
        () => new AIController('medium', line, centers, {}),
        /AI 适配器接口无效/
    );
});

test('AIController validates the forced-material tactical adapter method', () => {
    const adapter = new AIController('medium', line, centers).adapter;
    adapter.tacticalAnalyzer.findForcedMaterialGainInTwoMoves = undefined;
    assert.throws(
        () => new AIController('medium', line, centers, adapter),
        /AI 适配器接口无效/
    );
});


test('AIController prioritizes a proven forcing sequence and exposes its tactical telemetry', () => {
    const game = new GameState();
    game.currentTurn = 'blue';
    game.addNode(null, 0, 0, 6, 'red');
    game.addNode(null, 0, 0, 1, 'blue');
    const ai = new AIController('medium', line, centers);
    let analyzedRoot = null;
    ai.tacticalAnalyzer.findForcedWinInTwoMoves = (root, moves) => {
        analyzedRoot = root;
        return { moves: [moves[0]], nodes: 17, complete: true };
    };
    ai._search = () => {
        throw new Error('general search must not override a proven forcing win');
    };

    const move = ai.getBestMove(snapshot(game, 6, 1), 'blue');

    assert.ok(move);
    assert.equal(analyzedRoot.currentTurn, 'blue');
    assert.equal(ai.lastSearchStats.tacticalSequenceNodes, 17);
    assert.equal(ai.lastSearchStats.tacticalSequenceComplete, true);
    assert.equal(ai.lastSearchStats.forcedWinInTwoMoves, true);
    assert.match(ai.lastDecisionExplanation.summary, /连续攻击组合/);
    assert.ok(ai.lastDecisionExplanation.details.some(detail => detail.includes('对手选择哪一种合法回应')));
});


test('AIController prioritizes an attack that destroys the opponent final root immediately', () => {
    const game = new GameState();
    game.currentTurn = 'red';
    const redRoot = game.addNode(null, 0, 0, 1, 'red');
    const first = game.addNode(redRoot.id, 10, 0, 2, 'red');
    const second = game.addNode(first.id, 20, 0, 3, 'red');
    game.addNode(second.id, 30, 0, 4, 'red');
    game.currentTurn = 'blue';
    const blueRoot = game.addNode(null, 50, 0, 6, 'blue');
    game.addNode(blueRoot.id, 40, 0, 5, 'blue');

    const ai = new AIController('medium', line, centers);
    const move = ai.getBestMove(snapshot(game, 1, 6), 'blue');

    assert.ok(move);
    assert.equal(move.targetAreaId, 4);
    assert.equal(ai.lastSearchStats.completedDepth, 0);
    assert.match(ai.lastDecisionExplanation.summary, /立即获胜/);
    assert.ok(ai.lastDecisionExplanation.details.some(detail => detail.includes('1 个根节点')));
});


test('AIController sends verified forced material gains into general search', () => {
    const game = new GameState();
    game.currentTurn = 'blue';
    game.addNode(null, 0, 0, 6, 'red');
    game.addNode(null, 0, 0, 1, 'blue');
    const ai = new AIController('medium', line, centers);
    ai.tacticalAnalyzer.findForcedWinInTwoMoves = () => ({
        moves: [], nodes: 9, complete: true
    });
    ai.tacticalAnalyzer.findForcedMaterialGainInTwoMoves = (_root, moves) => ({
        moves: [moves[0]],
        nodes: 13,
        complete: true,
        guaranteedRootLoss: 1,
        guaranteedCascadeLoss: 2,
        guaranteedNodeLoss: 4
    });
    ai.tacticalAnalyzer.findForcedTacticalSequenceInThreeMoves = () => ({
        moves: [], nodes: 0, complete: true
    });
    let searchedMoves;
    let searchedHints;
    ai._search = (_game, moves, _side, _bases, _deadline, _startedAt, _budget, hints) => {
        searchedMoves = moves;
        searchedHints = hints;
        return moves[0];
    };

    const move = ai.getBestMove(snapshot(game, 6, 1), 'blue');

    assert.ok(move);
    assert.ok(searchedMoves.length > 0);
    assert.equal(searchedHints.length, 1);
    assert.equal(searchedHints[0], searchedMoves[0]);
    assert.equal(ai.lastSearchStats.tacticalSequenceNodes, 22);
    assert.equal(ai.lastSearchStats.tacticalSequenceComplete, true);
    assert.equal(ai.lastSearchStats.forcedMaterialGainInTwoMoves, true);
    assert.equal(ai.lastSearchStats.guaranteedTacticalRootLoss, 1);
    assert.equal(ai.lastSearchStats.guaranteedTacticalCascadeLoss, 2);
    assert.equal(ai.lastDecisionReason, 'search-with-tactical-hints');
});


test('AIController sends verified tactical sacrifices into general search', () => {
    const game = new GameState();
    game.currentTurn = 'blue';
    game.addNode(null, 0, 0, 6, 'red');
    game.addNode(null, 0, 0, 1, 'blue');
    const ai = new AIController('medium', line, centers);
    ai.tacticalAnalyzer.findForcedWinInTwoMoves = () => ({
        moves: [], nodes: 8, complete: true
    });
    ai.tacticalAnalyzer.findForcedMaterialGainInTwoMoves = () => ({
        moves: [], nodes: 9, complete: true,
        guaranteedRootLoss: 0, guaranteedCascadeLoss: 0, guaranteedNodeLoss: 0
    });
    ai.tacticalAnalyzer.findForcedTacticalSequenceInThreeMoves = (_root, moves) => ({
        moves: [moves[0]], nodes: 17, complete: true,
        guaranteedRootLoss: 0, guaranteedCascadeLoss: 3,
        guaranteedNodeGain: 2, guaranteedSelfLoss: 2,
        opponentAttackReplies: 2, sacrificeValidated: true
    });
    let searchedMoves;
    let searchedHints;
    ai._search = (_game, moves, _side, _bases, _deadline, _startedAt, _budget, hints) => {
        searchedMoves = moves;
        searchedHints = hints;
        return moves[0];
    };

    const move = ai.getBestMove(snapshot(game, 6, 1), 'blue');

    assert.ok(move);
    assert.ok(searchedMoves.length > 0);
    assert.equal(searchedHints.length, 1);
    assert.equal(searchedHints[0], searchedMoves[0]);
    assert.equal(ai.lastSearchStats.tacticalSequenceNodes, 34);
    assert.equal(ai.lastSearchStats.tacticalSequenceComplete, true);
    assert.equal(ai.lastSearchStats.forcedTacticalSequenceInThreeMoves, true);
    assert.equal(ai.lastSearchStats.counterattackSequence, true);
    assert.equal(ai.lastSearchStats.sacrificeValidated, true);
    assert.equal(ai.lastSearchStats.guaranteedTacticalSelfLoss, 2);
    assert.equal(ai.lastDecisionReason, 'search-with-tactical-hints');
});


test('AI keeps all legal candidates available to search when no immediate defense is mandatory', () => {
    const game = new GameState();
    game.currentTurn = 'red';
    game.addNode(null, 0, 0, 6, 'red');
    game.currentTurn = 'blue';
    const blueRoot = game.addNode(null, 0, 0, 1, 'blue');

    const ai = new AIController('medium', line, centers);
    const candidates = [
        { parentNodeId: blueRoot.id, targetAreaId: 2, x: 10, y: 0, attacks: false },
        { parentNodeId: blueRoot.id, targetAreaId: 3, x: 20, y: 0, attacks: false }
    ];
    let searchedCandidateCount = 0;
    ai._generateMoves = () => candidates;
    ai._simulateMove = state => state.clone();
    ai._scoreMove = () => 0;
    ai.tacticalAnalyzer.findMandatoryDefenses = (_game, moves) => ({
        moves: moves.slice(0, 1),
        hasImmediateThreat: false,
        immediateWinningMoves: 0
    });
    ai._search = (_game, moves) => {
        searchedCandidateCount = moves.length;
        return moves[moves.length - 1];
    };

    const move = ai.getBestMove(snapshot(game, 6, 1), 'blue');

    assert.ok(move);
    assert.equal(searchedCandidateCount, 2);
    assert.equal(ai.lastDecisionReason, 'search-selection');
});


test('expert AI neutralizes a branch-cut threat instead of growing past it', () => {
    const adjacency = {
        10: [30],
        25: [29],
        29: [25, 38],
        38: [29]
    };
    const game = new GameState();
    game.currentTurn = 'red';
    const redRoot = game.addNode(null, 0, 0, 46, 'red');
    const redA = game.addNode(redRoot.id, 0, 0, 47, 'red');
    const redB = game.addNode(redA.id, 0, 0, 16, 'red');
    const redC = game.addNode(redB.id, 0, 0, 11, 'red');
    const redD = game.addNode(redC.id, 0, 0, 33, 'red');
    const redAttacker = game.addNode(redD.id, 0, 0, 29, 'red');

    game.currentTurn = 'blue';
    const blueRoot = game.addNode(null, 0, 0, 19, 'blue');
    const blueTrunk = game.addNode(blueRoot.id, 0, 0, 10, 'blue');
    game.addNode(blueTrunk.id, 0, 0, 25, 'blue');
    const exposed = game.addNode(blueTrunk.id, 0, 0, 38, 'blue');
    const exposedChild = game.addNode(exposed.id, 0, 0, 7, 'blue');
    game.addNode(exposed.id, 0, 0, 34, 'blue');
    game.addNode(exposedChild.id, 0, 0, 21, 'blue');
    game.addNode(blueTrunk.id, 0, 0, 36, 'blue');
    exposed.isFrozen = true;

    const bases = { red: 1, blue: 50 };
    const ai = new AIController(
        'expert',
        adjacency,
        Array.from({ length: 50 }, (_, index) => [index * 10, 0])
    );
    const gameSnapshot = snapshot(game, bases.red, bases.blue);
    const legalMoves = ai._generateMoves(game, 'blue', bases);
    const counterattack = legalMoves.find(move =>
        move.parentNodeId === blueTrunk.childrenIds[0] && move.targetAreaId === 29
    );
    const exposedGrowth = legalMoves.find(move =>
        move.parentNodeId === blueTrunk.id && move.targetAreaId === 30
    );
    assert.ok(counterattack, 'blue must be able to remove the red attacker in area 29');
    assert.ok(exposedGrowth, 'the previously selected expansion into area 30 remains legal');

    const selected = ai.getBestMove(gameSnapshot, 'blue');
    assert.deepEqual(
        { parentNodeId: selected.parentNodeId, targetAreaId: selected.targetAreaId },
        { parentNodeId: counterattack.parentNodeId, targetAreaId: counterattack.targetAreaId }
    );
});

test('all six AI difficulties reject a root-first attack when an equivalent fortress-branch attack is safe', () => {
    const adjacency = {
        5: [31, 33],
        31: [5, 8],
        8: [31, 46, 40],
        33: [5, 14, 20, 46],
        14: [33],
        20: [33],
        46: [33, 8],
        35: [19],
        19: [35, 8],
        36: [37],
        37: [36],
        40: [8]
    };
    const game = new GameState();
    game.currentTurn = 'red';
    const redRoot = game.addNode(null, 0, 0, 35, 'red');
    const redBranch = game.addNode(redRoot.id, 190, 0, 19, 'red');
    game.addNode(redBranch.id, 80, 0, 8, 'red');
    game.addNode(null, 360, 0, 36, 'red');
    game.addNode(null, 370, 0, 37, 'red');
    // A separate root can attack area 8 without blocking the blue root-growth path.
    game.addNode(null, 400, 0, 40, 'red');

    game.currentTurn = 'blue';
    const fortifiedRoot = game.addNode(null, 50, 0, 5, 'blue');
    const fortress = game.addNode(fortifiedRoot.id, 330, 0, 33, 'blue');
    game.addNode(fortress.id, 140, 0, 14, 'blue');
    game.addNode(fortress.id, 200, 0, 20, 'blue');
    const safeAttacker = game.addNode(fortress.id, 460, 0, 46, 'blue');
    const exposedRoot = game.addNode(null, 50, 0, 5, 'blue');
    game.addNode(null, 50, 0, 5, 'blue');

    const bases = { red: 35, blue: 5 };
    const gameSnapshot = snapshot(game, bases.red, bases.blue);
    const areaCenters = Array.from({ length: 50 }, (_, index) => [index * 10, 0]);

    for (const difficulty of [
        'beginner', 'easy', 'medium', 'advanced', 'hard', 'expert'
    ]) {
        const ai = new AIController(difficulty, adjacency, areaCenters);
        const rootState = ai.adapter.createState(gameSnapshot);
        const legal = ai._generateMoves(rootState, 'blue', bases);
        const risky = legal.find(move =>
            move.parentNodeId === exposedRoot.id && move.targetAreaId === 8
        );
        const safe = legal.find(move =>
            move.parentNodeId === safeAttacker.id && move.targetAreaId === 8
        );
        assert.ok(risky, `${difficulty}: the unused root can legally attack area 8`);
        assert.ok(safe, `${difficulty}: the fortified branch can make the equivalent attack`);

        const generate = ai._generateMoves.bind(ai);
        let restrictRootCandidates = true;
        ai._generateMoves = (state, side, matchBases) => {
            const moves = generate(state, side, matchBases);
            if (restrictRootCandidates && side === 'blue') {
                restrictRootCandidates = false;
                return moves.filter(move =>
                    (move.parentNodeId === risky.parentNodeId && move.targetAreaId === risky.targetAreaId) ||
                    (move.parentNodeId === safe.parentNodeId && move.targetAreaId === safe.targetAreaId)
                );
            }
            return moves;
        };

        const riskyNext = ai._simulateMove(
            rootState, risky, 'blue', bases, { alreadyValidated: true }
        );
        const replyRisk = ai.tacticalAnalyzer.analyzeOpponentReplies(
            riskyNext,
            'blue',
            'red',
            bases,
            (state, side, matchBases) => ai._generateMoves(state, side, matchBases),
            (state, move, side, matchBases) => ai._simulateMove(
                state, move, side, matchBases, { alreadyValidated: true }
            )
        );
        assert.equal(replyRisk.worstReply.rootLoss, 1,
            `${difficulty}: the red reply must prove the exposed blue root is lost: ${JSON.stringify(replyRisk)}`);

        const selected = ai.getBestMove(gameSnapshot, 'blue');
        assert.deepEqual(
            { parentNodeId: selected.parentNodeId, targetAreaId: selected.targetAreaId },
            { parentNodeId: safe.parentNodeId, targetAreaId: safe.targetAreaId },
            `${difficulty}: prefer the equivalent attack from the protected branch`
        );
        assert.equal(ai.lastDecisionReason, 'structural-defense-priority', difficulty);
        assert.equal(ai.lastSearchStats.structuralDefense, true, difficulty);
        assert.equal(ai.lastSearchStats.mandatoryDefenseComplete, true, difficulty);
    }
});

test('non-terminal tactical hints reorder the root search without dropping candidates', () => {
    const game = new GameState();
    game.currentTurn = 'blue';
    game.addNode(null, 0, 0, 6, 'red');
    const blueRoot = game.addNode(null, 0, 0, 1, 'blue');
    const ai = new AIController('hard', line, centers);
    const state = ai.adapter.createState(snapshot(game, 6, 1));
    ai.adapter.setSideToMove(state, 'blue');
    const candidates = [
        { parentNodeId: blueRoot.id, targetAreaId: 2, x: 10, y: 0, _nextState: state.clone() },
        { parentNodeId: blueRoot.id, targetAreaId: 3, x: 20, y: 0, _nextState: state.clone() },
        { parentNodeId: blueRoot.id, targetAreaId: 4, x: 30, y: 0, _nextState: state.clone() }
    ];
    const hints = [candidates[2], candidates[0]];
    let searchedMoves;

    ai.searchEngine.search = options => {
        searchedMoves = options.rootMoves;
        return {
            move: options.rootMoves[0],
            value: 0,
            completedDepth: 1,
            nodes: 1,
            workUnits: 1,
            elapsedMs: 0
        };
    };

    const selected = ai._search(
        state, candidates, 'blue', { red: 6, blue: 1 },
        Infinity, ai.searchEngine.now(), 100, hints
    );

    assert.deepEqual(searchedMoves, [candidates[2], candidates[0], candidates[1]]);
    assert.equal(searchedMoves.length, candidates.length);
    assert.equal(selected, candidates[2]);
    assert.equal(ai.lastSearchStats.tacticalHintCount, 2);
});

test('root preparation stops at the shared deadline without dropping legal candidates', () => {
    const game = new GameState();
    game.currentTurn = 'red';
    game.addNode(null, 0, 0, 6, 'red');
    game.currentTurn = 'blue';
    game.addNode(null, 0, 0, 1, 'blue');
    const ai = new AIController('medium', line, centers);
    let now = 0;
    ai.searchEngine.now = () => now;
    const moves = [
        { parentNodeId: 2, targetAreaId: 2, x: 10, y: 0 },
        { parentNodeId: 2, targetAreaId: 3, x: 20, y: 0 },
        { parentNodeId: 2, targetAreaId: 4, x: 30, y: 0 }
    ];
    ai._generateMoves = () => moves;
    ai._simulateMove = () => {
        now = 200;
        return game.clone();
    };
    let scoreCalls = 0;
    ai._scoreMove = () => {
        scoreCalls++;
        return 1;
    };
    let capturedCandidates;
    ai.decisionCoordinator.resolve = ({ rankedMoves }) => {
        capturedCandidates = rankedMoves;
        return {
            move: rankedMoves[0],
            reason: 'search-selection',
            tacticalStats: { nodes: 0, workUnits: 0, totalNodes: 0, totalWorkUnits: 0 }
        };
    };

    const move = ai.getBestMove(snapshot(game, 6, 1), 'blue');

    assert.ok(move);
    assert.equal(capturedCandidates.length, moves.length);
    assert.ok(capturedCandidates[0]._nextState);
    assert.equal(capturedCandidates[0].score, Number.NEGATIVE_INFINITY);
    assert.equal(scoreCalls, 0, 'do not start scoring after simulation has exhausted the deadline');
    assert.equal(capturedCandidates[1]._nextState, undefined);
    assert.equal(capturedCandidates[1].score, Number.NEGATIVE_INFINITY);
    assert.equal(ai.lastPreparationComplete, false);
    assert.equal(ai.lastSearchStats.preparationComplete, false);
    assert.equal(ai.lastSearchStats.deadlineExceeded, true);
});
