<p align="center">
  <a href="./README.md">简体中文</a> | <a href="./README.en.md">English</a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/HTML5-E34F26?logo=html5&logoColor=white" alt="HTML5">
  <img src="https://img.shields.io/badge/CSS3-1572B6?logo=css3&logoColor=white" alt="CSS3">
  <img src="https://img.shields.io/badge/JavaScript-ES%20Modules-F7DF1E?logo=javascript&logoColor=black" alt="JavaScript ES Modules">
  <img src="https://img.shields.io/badge/Vite-6-646CFF?logo=vite&logoColor=white" alt="Vite 6">
  <img src="https://img.shields.io/badge/Node.js-20%2B-339933?logo=node.js&logoColor=white" alt="Node.js 20+">
  <img src="https://img.shields.io/badge/C%2B%2B-17-00599C?logo=cplusplus&logoColor=white" alt="C++17">
  <img src="https://img.shields.io/badge/WebView2-Windows-0078D4?logo=microsoft&logoColor=white" alt="Microsoft WebView2">
  <img src="https://img.shields.io/badge/License-GPL--3.0--or--later-blue.svg" alt="GPL-3.0-or-later">
</p>

# TreeGrow: Graph Theory

**TreeGrow: Graph Theory** is a strategy game built around graph topology and tree growth. Players establish root nodes on a procedurally generated regional map, expand their territory by growing branches, and use tree structures to organize attacks, defense, and combat.

The map is modeled as a graph of adjacent regions, while each player's territory consists of multiple trees rooted at their bases. Map connectivity determines expansion routes; parent-child relationships determine branch structure and combat consequences. Players must balance spatial expansion, branch development, protection of critical nodes, and attack timing.

**Play online:** https://zshebjtzs.github.io/tree-grow-game/

**Game rules:** This README introduces the game, its main features, and implementation. For the complete rules—including setup, growth restrictions, combat resolution, freezing, and victory conditions—see **[Game Rules](./GAME-RULES.md)**.

## Overview

- **Local PvP:** Two players take turns on the same device.
- **PvE:** Play against an AI opponent with six difficulty levels: Beginner, Easy, Normal, Advanced, Hard, and Expert.
- **Procedural maps:** Each match generates 50 Voronoi regions. Shared boundaries determine region connectivity.
- **Tree-based expansion:** Each side starts with three root nodes and gradually builds branches, forks, and fortresses.
- **Structural combat:** Attacks are resolved according to the target node and its ancestor branch structure. They may destroy entire branches or trigger freezing effects.
- **AI decision analysis:** The AI combines tactical proofs, structural risk assessment, and multi-ply search, and provides decision explanations and search information.
- **Match management:** Pause, save, load, match results, statistics, and rematches are supported.
- **Multiple platforms:** Play through GitHub Pages, run the browser offline package, or use the Windows desktop application.

## Core Gameplay

### The map is a graph

The map consists of polygonal regions. Two regions are adjacent only when they share a valid boundary; touching at a single corner does not establish connectivity. The game uses this region-adjacency graph to determine paths, growth range, and action legality.

### Each side controls a forest of trees

Each side starts with three root nodes, each forming an independent tree. Nodes are connected through parent-child relationships: a parent grows child nodes, and ordinary nodes can continue expanding or branch out. Root nodes have their own initial-growth rule.

### Combat depends on structure

Combat is not a simple comparison of node counts. The target node type, branching structure along its ancestor chain, and its descendants all affect the outcome. An attack may cut off a branch, destroy an entire tree, or freeze a surviving critical fork.

See the [Game Rules](./GAME-RULES.md) for complete resolution details.

## AI System

The AI is one of the project's core systems. All six difficulty levels share the same rule constraints, tactical analysis, position evaluation, and search algorithms. Difficulty differences come from computational budgets—not extra actions or altered game rules.

### Decision pipeline

The main AI components include:

- **TacticalAnalyzer:** Detects immediate winning moves, threats that must be answered, and provable multi-ply forcing tactics.
- **StrategicDecisionCoordinator:** Coordinates tactical findings and distinguishes mandatory defensive constraints from tactical hints used only to rank candidates.
- **PositionEvaluator:** Evaluates positions with a unified fixed-weight model, including base advancement, surviving roots, branch structure, root safety, cascading risk, and siege pressure.
- **SearchEngine:** Performs iterative deepening, Alpha-Beta / PVS search, and transposition-table optimization.
- **TreeGrowAIAdapter:** Connects game states, legal actions, combat resolution, and terminal-state checks to the generic search engine.

The decision process looks beyond the immediate gain of a move and analyzes possible opponent responses. It can identify immediate wins, risks to roots and critical branches, severe cascading losses, and verifiable multi-ply attacks or counterattacks. Only fully verified tactical facts can become hard constraints. If the analysis budget is exhausted, incomplete analysis is not treated as a conclusion.

### Six difficulty levels

| Difficulty | Max search depth | Target time budget | Max work budget |
| --- | ---: | ---: | ---: |
| Beginner | 1 | 25 ms | 500 |
| Easy | 2 | 50 ms | 1,500 |
| Normal | 4 | 150 ms | 6,000 |
| Advanced | 5 | 300 ms | 12,000 |
| Hard | 9 | 1,800 ms | 120,000 |
| Expert | 10 | 3,000 ms | 250,000 |

These values describe the current computational budgets. They are not fixed strength ratings established through large-scale match statistics. Actual search depth and execution time depend on position complexity and hardware.

### Asynchronous execution and rule consistency

The AI runs in a browser Web Worker so that search does not block the main thread. The Worker computes and returns candidate actions but does not modify the game state directly. The main thread validates the request and response, then checks the action again through the rule engine.

Players and AI share the same growth, combat, freezing, and victory rules. AI difficulty never changes the rules or bypasses action validation.

For more implementation details, see the [AI Architecture](./docs/architecture/AI-ARCHITECTURE.md).

## Technical Implementation

The project uses native browser technologies without a frontend framework or backend service. Game state, map topology, rule validation, combat resolution, AI decisions, and Canvas rendering are organized into separate modules.

### Map generation

Maps are generated with `d3-delaunay`. The program places seed points within the canvas, partitions the area into Voronoi regions, and iteratively adjusts the seed points to improve region distribution.

During map construction, shared polygon boundaries are analyzed to produce adjacency relationships and boundary-portal data. The rule engine uses adjacency data for pathfinding and legality checks, while the renderer uses portal data to draw branches crossing region boundaries.

### Game state and rules

- `GameState` manages the current turn, node collection, node IDs, and match state, and maintains a node-ID index.
- `RuleEngine` handles growth-path search and action legality checks.
- `CombatResolver` calculates node removal ranges and freezing targets based on tree structure.
- `ReplaySaveValidator` and the save codec modules validate match history, save data, and restoration.

Rule computation is separated from presentation: rule and combat modules calculate outcomes, while the main flow applies state changes, animations, feedback, and turn transitions.

### Rendering and interaction

The game uses HTML Canvas 2D to draw map regions, branches, nodes, and status effects. HTML provides interface controls for mode selection, difficulty, turn information, and saving/loading. Native JavaScript handles user input and game flow.

### Save files

Save files use a JSON data structure and the `.sav` extension. They contain map-generation data, both sides' bases, node trees, current turn, game mode, AI difficulty, and match history. When loading, the game reconstructs and validates the data in a temporary state. The current match is replaced only after validation succeeds, preventing invalid saves from corrupting an active match.

## Tech Stack

| Technology | Purpose |
| --- | --- |
| HTML5 | Page structure and interface controls |
| CSS3 | Layout and styling |
| JavaScript ES Modules | Game logic and module organization |
| Canvas 2D | Rendering maps, nodes, and branches |
| `d3-delaunay` | Delaunay triangulation and Voronoi generation |
| Web Worker | Running AI decisions in a background thread |
| Vite 6 | Development server and production builds |
| Node.js 20+ | Development, testing, and build environment |
| C++ / CMake / WebView2 | Native Windows desktop host |

## Local Development

Install **Node.js 20 or later**.

```bash
git clone https://github.com/zshebjtzs/tree-grow-game.git
cd tree-grow-game
npm install
npm run dev
```

Vite prints the local development URL in the terminal.

### Tests and builds

```bash
npm test
npm run build
npm run preview
```

- `npm test`: Runs the automated test suite using Node.js's built-in test runner.
- `npm run build`: Creates the production build in `dist/`.
- `npm run preview`: Previews the production build locally.

The project also provides dedicated verification scripts:

```bash
npm run benchmark:ai
npm run benchmark:replay
npm run verify:pages
```

- `benchmark:ai`: Collects AI decision time, search-node count, and search-depth data on fixed test positions.
- `benchmark:replay`: Measures match-history serialization, validation, and save encoding.
- `verify:pages`: Checks GitHub Pages build output, asset paths, and AI Worker availability. Run `npm run build` first.

CI runs automated tests, performance baselines, and production builds. Pull requests also compare AI decisions between the candidate revision and the target branch. The Windows desktop workflow separately compiles the native host and runs WebView2 page-loading and module-Worker smoke tests.

## Deployment and Releases

### GitHub Pages

The online version is hosted at:

https://zshebjtzs.github.io/tree-grow-game/

GitHub Actions automatically runs tests, builds the production bundle, and deploys Pages. After changes are merged into `main`, the deployment workflow builds the project and publishes `dist/`.

To enable Pages for the first time, set **Settings → Pages → Build and deployment → Source** to **GitHub Actions** in the repository settings.

### Windows browser offline package

1. Open the repository's [Releases page](https://github.com/zshebjtzs/tree-grow-game/releases/latest).
2. Download `tree-grow-game-windows-offline.zip` from the latest release assets.
3. Extract the archive and run `Start-Game.ps1`.

The startup script launches a static HTTP server bound to the local loopback interface and opens the browser. All game assets are included in the package. No internet connection, Node.js, or Python installation is required at runtime.

Do not open `dist/index.html` directly. Browsers restrict ES Modules and Web Workers on `file://` pages; use the local HTTP address provided by the startup script.

### Windows desktop application

1. Open the [Windows Desktop Build workflow](https://github.com/zshebjtzs/tree-grow-game/actions/workflows/windows-desktop.yml).
2. Open the latest successful workflow run and download `TreeGrow-Windows-x64` from **Artifacts**.
3. Extract it and run `TreeGrow.exe`. Keep the `www/` directory beside the executable.
4. The target computer must have the **Microsoft Edge WebView2 Evergreen Runtime** installed. This system runtime is not included in the package.

The desktop application does not require Node.js, Python, or a local HTTP server. Actions build artifacts have a retention period; desktop packages for formal releases are uploaded as Release assets.

### Official releases

Official releases use a manually triggered Draft Release workflow:

1. Push a tag that follows the version format.
2. Open **Actions → Draft Release → Run workflow** and enter the existing tag.
3. The workflow runs tests, builds the browser offline package, generates Release Notes from GitHub commit history, and creates a Draft Release.
4. Review and edit the Release Notes, then upload the corresponding `TreeGrow-Windows-x64.zip` to the Draft Release.
5. Verify the version information and release assets, then publish the release manually.

The workflow does not publish a formal release automatically.

## Project Structure

```text
tree-grow-game/
├── .github/
│   └── workflows/          # CI, Pages, Windows desktop build, and Draft Release
├── css/                    # Stylesheets
├── desktop/                # Native Windows WebView2 host
├── docs/
│   ├── architecture/       # Current architecture documentation
│   ├── systems/            # System implementation notes
│   └── archive/            # Historical audits, plans, and acceptance records
├── js/
│   ├── ai/                 # AI evaluation, tactics, coordination, search, and Worker
│   ├── app/                # Application state and match configuration
│   ├── core/               # Map generation and topology data
│   ├── game/               # Game state, rules, combat, and match statistics
│   ├── presentation/       # Combat presentation, animation, and audio
│   ├── renderer/            # Canvas 2D rendering
│   ├── replay/              # Match history and replay-data validation
│   ├── storage/             # Save encoding and decoding
│   ├── tutorial/            # Tutorial module
│   └── main.js              # Game entry point and flow coordination
├── scripts/                 # Startup, benchmarks, and development utilities
├── tests/                   # Integration tests
├── GAME-RULES.md            # Complete game rules
├── LICENSE                  # Source code license: GPL-3.0-or-later
├── LICENSE-DOCUMENTATION    # Documentation license: CC BY-NC-SA 4.0
├── THIRD_PARTY_NOTICES.md   # Third-party license notices
├── CONTRIBUTING.md          # Contribution guidelines
├── README-OFFLINE.txt       # Browser offline package instructions
├── README.md                # Simplified Chinese project README
├── README.en.md             # English README
├── index.html               # Page entry point
├── package.json             # Dependencies and npm scripts
└── vite.config.js           # Vite build configuration
```

## License

This project uses a layered licensing model:

- **Software source code:** Licensed under [GNU GPL-3.0-or-later](./LICENSE). You may use, study, modify, and distribute the code. Distribution of modified versions covered by the GPL must comply with the applicable GPL obligations.
- **Project documentation and gameplay-design text:** Original content in `README.md`, `README.en.md`, `GAME-RULES.md`, Markdown files under `docs/`, `README-OFFLINE.txt`, and `CONTRIBUTING.md` that project contributors are authorized to license is made available under [CC BY-NC-SA 4.0](./LICENSE-DOCUMENTATION). Non-commercial sharing and adaptation are allowed with attribution, indication of changes, and distribution of adaptations under the same or a compatible license.
- **Third-party components:** These are not relicensed under the terms above and remain subject to their respective licenses. See [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md) for identified components and license information.

Earlier versions of this project were released under the MIT License. This change does not revoke rights already granted for those versions; they may still be used under the license accompanying their original release. Source code in the current version is released under GPL-3.0-or-later to the extent that project contributors are authorized to license it.

The documentation license covers only original expression that project contributors are authorized to license. It does not claim or sublicense works by other authors, nor does it grant copyright licenses over abstract gameplay ideas, rules, or game mechanics.

## Acknowledgements

Special thanks to the Bilibili creator **“浩辰-_-”** for the original paper game *Growth Tree*, which inspired the core gameplay. Map generation uses the open-source project [d3-delaunay](https://github.com/d3/d3-delaunay).
