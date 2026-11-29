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

# 生长树：图论

**生长树：图论（TreeGrow: Graph Theory）** 是一款以图论拓扑和树形扩张为核心的策略游戏。玩家在随机生成的区域地图上建立根节点，通过生长枝条扩张势力，并利用树形结构组织进攻、防守与战斗。

游戏将地图抽象为区域邻接图，将双方势力表示为多棵以根节点为起点的树。地图连通关系决定扩张路径，节点的父子关系则决定枝条结构与战斗后果。玩家需要在空间扩张、分支经营、关键节点保护和进攻时机之间作出取舍。

**在线游玩：** https://zshebjtzs.github.io/tree-grow-game/

**详细规则：** 本文介绍游戏概念、主要功能与软件实现。开局流程、生长限制、战斗结算、冻结机制和胜负条件等完整规则，请阅读 **[《游戏规则说明》](./GAME-RULES.md)**。

## 游戏概览

- **双人对战（PVP）**：两名玩家在同一设备上轮流操作。
- **人机对战（PVE）**：与 AI 对手进行对局，提供入门、简单、普通、进阶、困难、专家六档难度。
- **随机地图**：每局生成由 50 个 Voronoi 区域组成的地图，区域共享边界决定可通行关系。
- **树形扩张**：双方从各自基地的三个根节点出发，逐步建立枝条、分叉和堡垒。
- **结构化战斗**：攻击会根据目标节点及其祖先分支结构结算，可能摧毁整段枝条或触发冻结。
- **AI 决策分析**：AI 会结合战术证明、结构风险评估和多回合搜索选择行动，并提供行动理由与搜索信息。
- **对局管理**：支持暂停、存档、读档、对局结算、统计信息和再战。
- **多平台运行**：支持 GitHub Pages 在线游玩、浏览器离线运行和 Windows 桌面版。

## 核心玩法

### 地图是一张图

地图由多个多边形区域组成。两个区域只有共享有效边界才算相邻，单纯角点接触不构成连通关系。游戏使用区域邻接图判断路径、生长范围和行动合法性。

### 势力是一组树

每方开局拥有三个根节点，它们分别构成独立的树。节点通过父子关系连接：父节点生长出子节点，普通节点可以继续扩张或分叉。根节点具有独立的首次生长规则。

### 战斗取决于结构

攻击不是简单比较双方节点数量。目标节点的类型、父链上的分叉结构以及其下游后代，都会影响战斗结算。一次攻击可能切断一段枝条、摧毁整棵树，或冻结保留下来的关键分叉节点。

完整判定细节见 [游戏规则说明](./GAME-RULES.md)。

## AI 系统

AI 是项目的核心系统之一。当前六档难度使用同一套规则约束、战术分析、局面评估和搜索算法；难度差异来自计算预算，而不是额外行动或不同的游戏规则。

### 决策流程

AI 的主要决策组件包括：

- **TacticalAnalyzer**：检查立即获胜机会、必须应对的威胁，以及可证明的多回合强制战术。
- **StrategicDecisionCoordinator**：协调战术分析结果，区分必须遵守的防守约束与仅用于候选排序的战术提示。
- **PositionEvaluator**：使用统一的固定权重模型评估局面，包括基地推进、存活根节点、枝条结构、根节点安全、级联风险和攻城态势。
- **SearchEngine**：执行迭代加深、Alpha-Beta / PVS 搜索和置换表优化。
- **TreeGrowAIAdapter**：将游戏状态、合法行动、战斗结算和终局判定接入通用搜索引擎。

决策过程不仅考虑当前一步的收益，还会分析对手可能的回应。系统能够识别立即胜势、根节点与关键枝条风险、严重级联损失，以及可验证的多回合进攻和反击机会。只有经过完整验证的战术事实才能成为硬性约束；分析预算耗尽时，不会把未完成的分析误当成结论。

### 六档难度

| 难度 | 最大搜索深度 | 目标时间预算 | 最大工作量预算 |
| --- | ---: | ---: | ---: |
| 入门 | 1 | 25 ms | 500 |
| 简单 | 2 | 50 ms | 1,500 |
| 普通 | 4 | 150 ms | 6,000 |
| 进阶 | 5 | 300 ms | 12,000 |
| 困难 | 9 | 1,800 ms | 120,000 |
| 专家 | 10 | 3,000 ms | 250,000 |

以上是当前的计算预算配置，不代表已经通过大规模对局统计得到的固定实力评级。实际搜索深度和耗时会受到局面复杂度与运行设备影响。

### 异步执行与规则一致性

AI 在浏览器 Web Worker 中运行，避免搜索阻塞主线程。Worker 只负责计算并返回候选行动，不直接修改游戏状态。主线程会检查请求和返回数据，并再次通过规则引擎验证行动。

AI 与玩家共享同一套生长、战斗、冻结和胜负规则。AI 难度不会改变规则，也不会绕过合法性检查。

更多设计细节见 [AI 架构说明](./docs/architecture/AI-ARCHITECTURE.md)。

## 技术实现

项目使用浏览器原生技术构建，没有引入前端框架或后端服务。游戏状态、地图拓扑、规则判定、战斗结算、AI 决策和画布渲染被拆分为独立模块。

### 地图生成

地图使用 `d3-delaunay` 生成。程序在画布范围内生成种子点，通过 Voronoi 图划分区域，并迭代调整种子点以改善区域分布。

地图构建阶段会分析区域多边形的共享边界，生成邻接关系和边界门户数据。规则引擎使用邻接关系执行路径搜索与合法性判断，渲染器使用门户数据绘制跨区域枝条。

### 游戏状态与规则

- `GameState` 管理当前回合、节点集合、节点编号和对局结束状态，并维护节点 ID 索引。
- `RuleEngine` 负责生长路径搜索和行动合法性检查。
- `CombatResolver` 根据节点树结构计算战斗造成的节点移除范围和冻结目标。
- `ReplaySaveValidator` 与存档编解码模块负责对局历史、存档结构和恢复过程的校验。

规则计算与画面表现分离：规则和战斗模块负责计算结果，主流程再执行状态变更、动画反馈和回合切换。

### 渲染与交互

游戏使用 HTML Canvas 2D 绘制地图区域、枝条、节点和状态效果。HTML 负责模式选择、难度设置、回合提示和存读档等界面控件；原生 JavaScript 处理用户输入与游戏流程。

### 存档

存档使用 JSON 数据结构，并以 `.sav` 文件保存。数据包含地图生成信息、双方基地、节点树、当前回合、游戏模式、AI 难度及对局历史等内容。读档时会先在临时状态中重建并校验数据，验证成功后才替换当前对局，避免无效存档污染正在进行的游戏。

## 技术栈

| 技术 | 用途 |
| --- | --- |
| HTML5 | 页面结构与交互控件 |
| CSS3 | 页面布局与样式 |
| JavaScript ES Modules | 游戏逻辑与模块组织 |
| Canvas 2D | 地图、节点和枝条渲染 |
| `d3-delaunay` | Delaunay 三角剖分与 Voronoi 区域生成 |
| Web Worker | 在后台线程执行 AI 决策 |
| Vite 6 | 本地开发服务器与生产构建 |
| Node.js 20+ | 开发、测试和构建环境 |
| C++ / CMake / WebView2 | Windows 桌面宿主 |

## 本地开发

需要安装 **Node.js 20 或更高版本**。

```bash
git clone https://github.com/zshebjtzs/tree-grow-game.git
cd tree-grow-game
npm install
npm run dev
```

Vite 启动后会在终端显示本地访问地址。

### 测试与构建

```bash
npm test
npm run build
npm run preview
```

- `npm test`：运行基于 Node.js 内置测试运行器的自动化测试。
- `npm run build`：生成生产构建文件，输出目录为 `dist/`。
- `npm run preview`：在本地预览生产构建结果。

项目还提供专项验证脚本：

```bash
npm run benchmark:ai
npm run benchmark:replay
npm run verify:pages
```

- `benchmark:ai`：在固定测试局面上采集 AI 决策耗时、搜索节点和深度等数据。
- `benchmark:replay`：采集对局历史序列化、校验和存档编码的性能数据。
- `verify:pages`：检查 GitHub Pages 构建产物、资源路径和 AI Worker 是否完整。运行前应先执行 `npm run build`。

CI 会运行自动化测试、性能基线采集和生产构建；Pull Request 还会比较候选版本与目标分支的 AI 决策差异。Windows 桌面构建工作流会单独编译原生宿主，并执行 WebView2 页面与模块 Worker 冒烟测试。

## 部署与发行

### GitHub Pages

在线版本部署在：

https://zshebjtzs.github.io/tree-grow-game/

仓库通过 GitHub Actions 自动执行测试、生产构建和 Pages 部署。将变更合并到 `main` 后，部署工作流会构建项目并发布 `dist/`。

首次启用 Pages 时，需要在仓库 **Settings → Pages** 中将 **Build and deployment → Source** 设置为 **GitHub Actions**。

### Windows 浏览器离线版

1. 打开仓库的 [Releases 页面](https://github.com/zshebjtzs/tree-grow-game/releases/latest)。
2. 在最新版本的 Assets 中下载 `tree-grow-game-windows-offline.zip`。
3. 解压后运行 `Start-Game.ps1`。

启动脚本会在本机回环地址启动静态 HTTP 服务并打开浏览器。游戏资源包含在压缩包中，运行时不需要互联网连接，也不需要安装 Node.js 或 Python。

不要直接双击 `dist/index.html`：浏览器对 `file://` 页面中的 ES Modules 和 Web Worker 有加载限制，应通过启动脚本提供的本地 HTTP 地址访问。

### Windows 桌面版

1. 打开 [Windows Desktop Build 工作流](https://github.com/zshebjtzs/tree-grow-game/actions/workflows/windows-desktop.yml)。
2. 进入最近一次成功的工作流运行记录，在 **Artifacts** 区域下载 `TreeGrow-Windows-x64`。
3. 解压后运行 `TreeGrow.exe`，并保持 `www/` 文件夹与可执行文件位于同一目录。
4. 目标电脑需要安装 **Microsoft Edge WebView2 Evergreen Runtime**。该系统运行时不包含在压缩包中。

桌面版不需要 Node.js、Python 或本地 HTTP 服务。Actions 构建产物有保留期限；正式版本的桌面包会在发布流程中作为 Release 资产上传。

### 正式版本发行

正式发行采用人工触发的 Draft Release 工作流：

1. 推送符合版本格式的 Tag。
2. 在 **Actions → Draft Release → Run workflow** 中输入已存在的 Tag。
3. 工作流运行测试、构建浏览器离线包，并根据 GitHub 提交记录生成 Release Notes，创建 Draft Release。
4. 审核并修订 Release Notes，将对应版本的 `TreeGrow-Windows-x64.zip` 上传到 Draft Release。
5. 检查版本信息和发行资产后，由维护者手动发布。

工作流不会自动发布正式 Release。

## 项目结构

```text
tree-grow-game/
├── .github/
│   └── workflows/          # CI、Pages、Windows 桌面构建与 Draft Release
├── css/                    # 页面样式
├── desktop/                # Windows 原生 WebView2 宿主
├── docs/
│   ├── architecture/       # 当前架构说明
│   ├── systems/            # 系统实现说明
│   └── archive/            # 历史审计、计划与验收记录
├── js/
│   ├── ai/                 # AI 评估、战术分析、决策协调、搜索与 Worker
│   ├── app/                # 应用状态与对局配置
│   ├── core/               # 地图生成及拓扑数据
│   ├── game/               # 游戏状态、规则、战斗与对局统计
│   ├── presentation/       # 战斗表现、动画与音效
│   ├── renderer/            # Canvas 2D 渲染
│   ├── replay/              # 对局历史与回放数据校验
│   ├── storage/             # 存档编解码
│   ├── tutorial/            # 教程模块
│   └── main.js              # 游戏入口与流程协调
├── scripts/                 # 启动、基准测试和开发辅助脚本
├── tests/                   # 集成测试
├── GAME-RULES.md            # 完整游戏规则
├── LICENSE                  # 源代码许可证：GPL-3.0-or-later
├── LICENSE-DOCUMENTATION    # 文档许可证：CC BY-NC-SA 4.0
├── THIRD_PARTY_NOTICES.md   # 第三方组件许可证声明
├── CONTRIBUTING.md          # 贡献指南
├── CONTRIBUTORS.md          # 贡献者名单与社区设计采纳记录
├── README-OFFLINE.txt       # 浏览器离线发行包使用说明
├── README.md                # 简体中文项目说明
├── README.en.md             # English README
├── index.html               # 页面入口
├── package.json             # 依赖与 npm 脚本
└── vite.config.js           # Vite 构建配置
```

## 许可证

本项目采用分层许可：

- **软件源代码**：采用 [GNU GPL-3.0-or-later](./LICENSE)。你可以使用、研究、修改和分发代码；分发受 GPL 覆盖的修改版本时，必须遵守 GPL 的相应义务。
- **项目文档与玩法设计文本**：README.md、README.en.md、GAME-RULES.md、docs/ 下的 Markdown 文档、README-OFFLINE.txt 和 CONTRIBUTING.md 中由项目贡献者原创且有权许可的内容，采用 [CC BY-NC-SA 4.0](./LICENSE-DOCUMENTATION)。允许非商业分享和改编，但须署名、标明修改，并以相同或兼容许可分享改编内容。
- **第三方组件**：不纳入上述重新许可范围，继续适用各自原许可证。已识别组件及其许可证见 [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md)。

本项目早期版本曾以 MIT License 发布。本次变更不撤销此前版本已经授予的 MIT 权利；旧版本仍可依据其发布时附带的许可证使用。当前版本中由项目贡献者有权许可的源代码按 GPL-3.0-or-later 发布。

文档许可仅覆盖项目贡献者有权许可的原创表达，不代表项目取得或转授其他作者的作品权利，也不对抽象玩法、规则思想或游戏机制本身作版权许可。

## 贡献者与致谢

项目贡献者及社区设计来源的采纳记录见 **[贡献者名单](./CONTRIBUTORS.md)**。

感谢 B 站 UP 主 **“浩辰-_-”** 的原创纸上游戏《生长树》提供核心玩法灵感；地图生成使用了开源项目 [d3-delaunay](https://github.com/d3/d3-delaunay)。
