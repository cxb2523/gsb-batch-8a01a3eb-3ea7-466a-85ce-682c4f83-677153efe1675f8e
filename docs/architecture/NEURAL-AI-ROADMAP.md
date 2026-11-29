# TreeGrow Neural AI：架构与研究路线

状态：N0 可行性审计与评测设计已完成；尚未引入模型、训练代码或运行时依赖。本文是持续维护的研究基线，不是一次性实现清单。

## 1. 目标与设计原则

目标是在保留 TreeGrow 现有规则模拟和搜索能力的前提下，引入可训练的局面表示与策略评估能力，逐步形成可替换、可测量、可回退的混合式 AI。

核心原则：

1. **规则仍由正式游戏代码定义。** 神经网络不得判定行动是否合法，也不得复制生长、战斗、冻结、连锁摧毁或终局规则。
2. **先替换评估，不先替换搜索。** 第一版神经网络优先提供 Value 与 Policy；现有 Minimax / Alpha-Beta / PVS 继续负责推演。
3. **先证明收益，再增加复杂度。** 先与当前固定权重评估器进行相同局面、相同预算的对照；没有稳定收益，不接入正式 AI。
4. **训练与运行分离。** Python/PyTorch 负责离线数据处理和训练；游戏仍使用 JavaScript ES Modules。
5. **模型可选、版本化、可回退。** 模型加载失败、版本不匹配或推理超时时，必须能够退回当前传统评估器。
6. **按阶段交付。** 每个阶段独立测试、审查和回滚；不一次性重写 AI。
7. **Classic 规则不因 AI 研究而改变。** 所有数据和实验都必须标注规则、地图生成器及特征版本。

## 2. 当前代码基线（N0 静态审计）

审计对象为仓库当前默认分支的 AI 核心实现，重点文件：

- `js/ai/AIController.js`
- `js/ai/SearchEngine.js`
- `js/ai/PositionEvaluator.js`
- `js/ai/TacticalAnalyzer.js`
- `js/ai/StrategicDecisionCoordinator.js`
- `js/ai/TreeGrowAIAdapter.js`
- `js/ai/AIAdapterRegistry.js`
- `js/ai/AIWorker.js`
- `js/ai/DifficultyProfiles.js`
- `scripts/benchmark-ai.js`
- `scripts/tournament-ai.js`
- `scripts/analyze-ai-save.js`

### 2.1 已有能力

- 搜索：迭代加深、Alpha-Beta、PVS、置换表、Aspiration Window、时间/工作量预算。
- 战术：立即胜利、必要防守、根节点与级联损失风险、有限深度强制战术验证。
- 规则一致性：合法行动生成、状态模拟和战斗结算复用 TreeGrow Adapter、RuleEngine 与 CombatResolver。
- 评估：固定权重模型，包含基地距离、存活节点/根节点、结构稳定性、根链暴露、增长空间、基地威胁和攻城指标。
- 运行时：AIWorker 承担同步计算；主线程对返回行动再次进行规则验证。
- 扩展边界：AIAdapterRegistry 当前只注册 `tree-grow`，通用 SearchEngine 不直接读取 TreeGrow 节点字段。

六档难度共用规则、战术层、评估权重和搜索实现，主要通过最大深度、时间预算及工作量预算区分。当前配置为：

| 难度 | 最大深度 | 目标预算 | 最大工作量 |
|---|---:|---:|---:|
| beginner | 1 | 25 ms | 500 |
| easy | 2 | 50 ms | 1,500 |
| medium | 4 | 150 ms | 6,000 |
| advanced | 5 | 300 ms | 12,000 |
| hard | 9 | 1,800 ms | 120,000 |
| expert | 10 | 3,000 ms | 250,000 |

这些配置是计算预算，不是已被统计证明的棋力等级。

### 2.2 现有 Benchmark 的覆盖与缺口

`scripts/benchmark-ai.js` 已提供四类确定性合成局面：sparse、quiet、branching、combat；每类进行预热和重复采样，并记录决策耗时分位数、准备/搜索耗时、节点数、战术统计、完成深度和部分 PVS/Alpha-Beta 一致性。

`scripts/analyze-ai-save.js` 可以从经过验证的存档/历史记录中恢复真实决策前局面，适合补充真实对局样本。

当前评测基础仍有以下边界：

- 合成固定局面主要用于性能和回归，不足以代表完整地图分布。
- 缺少统一、版本化的战术局面集及其预期结果标签。
- 缺少供策略网络学习的合法行动分布标签。
- 缺少独立于当前固定权重评估器的局面价值标签或可信结果标签集合。
- Node 基准不等于浏览器 Worker / WebView2 的端到端推理表现。
- 现有锦标赛工具可供人工授权后使用，但本阶段不运行自我对弈、锦标赛或批量对局。

历史 AI A0/A8 文档保留了早期审计、战术修复和基准演进记录；它们是历史证据，不应替代当前源码与本文件的现状描述。

## 3. 目标架构：规则搜索 + 神经网络

第一版采用混合架构：

```
Game State
   |
   +--> Authoritative Adapter / Rule Engine
   |       +--> Legal Actions
   |       +--> State Transitions
   |
   +--> State Encoder
           |
       Neural Model
        + Value Head: position value
        + Policy Head: legal-action prior
           |
       Existing Search Engine
        + neural leaf evaluation
        + policy-guided move ordering
           |
       Main-thread legality revalidation
           |
       Execute Action
```

### 3.1 第一版网络职责

**Value Head**

输入局面及评估视角，输出有界价值，例如当前行动方的胜负倾向。训练标签需要明确区分：
- 搜索教师的估值（teacher value）：反映当前教师搜索与评估器的判断；
- 终局结果（outcome）：来自完整对局的真实结果；
- 战术标签（tactical label）：例如是否存在立即胜利或已验证的强制防守。

三类标签不能混为同一个“真值”。第一阶段可先蒸馏教师估值，并保留终局结果作为独立标签；后续再比较不同训练目标。

**Policy Head**

只对规则引擎提供的合法候选行动评分。行动不是固定棋盘格索引，而是由“生长父节点 + 目标区域”组成的动态候选。网络输出候选 logits / prior，不负责生成或放宽合法行动集合。

**Auxiliary Heads（可选）**

只有当数据标签可靠且能证明改善表示学习时，才加入根节点风险、级联损失、基地威胁等辅助任务。不要在第一版一次性预测所有人工指标。

### 3.2 图表示：异构图作为优先研究方向

TreeGrow 同时存在两种不同结构：

1. Voronoi 地图的区域邻接图；
2. 玩家生长树的父子关系图。

并且多个根节点可能位于同一个地图区域，因此不能简单把“区域”和“生长节点”合并为同一种图节点。

推荐的初始异构图表示：

- **Area 实体**：每个地图区域一个节点，包含归一化坐标、邻接度、占用摘要等特征。
- **Growth 实体**：每个存活生长节点一个节点，包含所属方、是否根节点、冻结状态、首次生长标记、子节点数量、结构度数等特征。
- **Spatial 邻接关系**：Area → Area，表示 Voronoi 区域相邻。
- **Occupies 关系**：Growth → Area，表示生长节点占据哪个区域。
- **Tree Parent/Child 关系**：Growth → Growth，保留方向，表达树形势力结构。

第一版不假定地图边界长度等尚未进入 Worker 数据协议的特征可用；先使用已可靠存在的数据。所有特征必须由明确的 `featureVersion` 管理，并能从同一局面快照确定性重建。

建议先比较轻量关系感知 Message Passing / R-GNN 与简单 MLP 基线。GNN 是优先研究方向，不是未经实验即锁定的最终架构。CNN 只有在证明二维空间栅格化没有损失关键拓扑信息时才值得加入对照。

### 3.3 动态行动评分

对于局面编码 (h_s)、生长父节点表示 (h_p) 和目标区域表示 (h_t)，可用共享打分器计算：

```
logit(a) = Score(h_s, h_parent(a), h_target(a), action_features(a))
prior(a) = softmax(logit(a)) over legal actions
```

这样能够适配不同地图大小和不同合法行动数量，不需要为每种地图固定输出层。

## 4. 训练路线

### N1 — 数据契约与固定局面集

定义版本化样本格式，至少包括：

- `schemaVersion`
- `rulesetId` / `rulesVersion`
- `mapGeneratorVersion` 与地图 seed 或可复现地图数据
- `featureVersion`
- `stateSnapshot`、`sideToMove`
- `legalActions`（由正式规则引擎生成）
- `source`（合成局面、经验证存档、人工构造局面或教师搜索）
- 可选的 `teacherPolicy`、`teacherValue`、`outcome`、`tacticalLabels`

样本应保存局面身份和来源，避免只存模型输入而失去回放、审计和重算能力。训练集与验证/测试集必须按对局或地图 seed 分组隔离，不能将同一对局的相邻局面随机拆到不同集合。

### N2 — 监督学习 / 策略蒸馏

先用现有搜索 AI 产生教师决策标签。对同一局面记录完整合法行动集合及教师搜索分布/排名，而不是只保存单个最终着法。若当前 SearchEngine 尚不能提供稳定的根行动访问分布，应先增加只读 telemetry，不应伪造 policy target。

初始损失可采用：

```
L = lambda_policy * L_policy
  + lambda_value * L_value
  + lambda_aux * L_aux
```

其中辅助损失默认关闭。先建立 MLP 基线，再与异构 GNN 比较，确认图结构建模确有增益后再扩大模型。

### N3 — Neural Evaluator 接入

将神经网络封装为独立 evaluator/provider，与现有固定权重评估器并存：
- `heuristic`：当前固定权重评估；
- `neural`：模型 Value Head；
- `hybrid`：受控融合两者。

初期只替换搜索叶节点的战略评估，保留终局分值和正式战术硬约束。必须通过固定局面差分、合法性、搜索一致性和性能回归。不能让神经网络覆盖已验证的立即胜利、必要防守等规则/战术事实。

### N4 — Policy-guided Search

在 N3 有稳定价值后，用 Policy Head 优化行动排序。Policy prior 只能改变搜索顺序，不得静态删除合法根候选。记录排序质量、节点数、完成深度和同预算决策耗时，比较是否减少无效搜索。

### N5 — 运行时推理与模型交付

训练端使用 Python + PyTorch。模型导出格式与运行时待原型比较；ONNX Runtime Web 是候选，而非预先锁定。验证：
- Web Worker 与浏览器支持；
- WebView2 桌面环境兼容性；
- CPU / WebGPU 可用性与回退；
- 模型下载、缓存、加载失败和版本不匹配；
- 推理耗时、内存和模型体积；
- 旧设备或无模型环境下退回 heuristic 的正确性。

推理运行时不得成为游戏启动和基础对局的硬依赖。

### N6 — 强化学习研究

只有监督学习模型和混合搜索已形成可信基线后，才研究自我对弈强化学习或 AlphaZero 风格 MCTS。强化学习是后续研究选项，不是 N0–N5 的前置条件。

任何自我对弈、锦标赛或大规模生成任务均作为独立实验，必须由项目所有者明确授权后执行。不得将小样本对战结果表述为普遍棋力证明。

## 5. Benchmark 设计

评测分为互相独立的层次：

### A. 规则与战术正确性

- 立即胜利识别率；
- 必须防守局面的命中率；
- 根节点与级联损失风险漏判率；
- 返回行动合法率；
- 神经网络启用前后正式规则模拟结果一致性。

规则正确性不能用平均胜率代替。

### B. 固定局面决策质量

建立版本化位置集，覆盖：
- 安静扩张与分支构造；
- 基地竞速、路线阻断与空间受限；
- 单根暴露、多根同时受威胁；
- 直接攻击、根节点摧毁与复杂级联；
- 进攻与防守取舍；
- 中盘、多分支残局和低行动数局面。

每个样本应包含可复现来源、合法行动、必要战术事实和标签来源。教师 AI 的选择只能称为教师标签，不自动等于最优解。可解的小型局面优先使用精确搜索结果作为 oracle；无法精确求解的局面保留不确定性标记。

### C. 计算性能

记录完整决策耗时 P50/P95、模型推理耗时、准备耗时、搜索耗时、节点数、完成深度、模型大小、内存占用和 Worker 端到端延迟。

比较时固定局面、硬件、运行时、搜索预算和模型版本。Node CI 数据与真实浏览器 / WebView2 数据分开报告。不要将跨机器毫秒数直接比较。

### D. 棋力与泛化

后续经授权后，在独立地图 seed 上做红蓝换色配对测试，报告胜/和/负、配对得分率、置信区间、对局长度和战术错误分类。训练、验证、测试按 seed 或完整对局隔离。

### E. 结果判定

- 棋力、战术可靠性、运行时成本是不同维度，必须分别报告。
- 神经网络仅提高推理耗时或节点数，不代表棋力提升。
- 模型在训练来源地图上表现好，不代表能泛化到陌生拓扑。
- 不预先设定没有基线依据的胜率阈值；先取得可重复基线，再制定验收标准。

## 6. 模型与数据版本治理

模型清单至少记录：

- `modelId`、`modelVersion`、模型文件哈希；
- `schemaVersion`、`featureVersion`；
- `rulesetId`、`rulesVersion`、`mapGeneratorVersion`；
- 训练数据版本、数据来源摘要；
- 网络结构、训练配置、随机种子；
- 验证集结果、基准环境和导出格式。

未知或不兼容的模型/特征版本必须明确拒绝加载并回退，不得静默使用错误输入解释局面。

## 7. 阶段路线与验收门槛

- [x] **N0 — Feasibility & Benchmark Audit**：审查现有 AI、确认可复用组件、盘点基准工具、定义神经网络研究边界。
- [ ] **N1 — Dataset Contract & Position Suite**：样本 schema、固定局面集、标签定义、数据隔离和导出验证。
- [ ] **N2 — Offline Model Baseline**：Python/PyTorch 训练管线；MLP 与异构 GNN 的最小可比实验。
- [ ] **N3 — Neural Evaluator Prototype**：离线推理与现有固定评估器差分，不接入正式玩家对局。
- [ ] **N4 — Hybrid Search Integration**：Value / Policy 与现有搜索协作，保留 heuristic fallback。
- [ ] **N5 — Runtime Packaging**：浏览器 Worker / WebView2 推理、模型版本治理与性能验收。
- [ ] **N6 — Reinforcement Learning Research**：在前序阶段通过后再评估自我对弈与 MCTS。

每个阶段应形成独立 PR 和验收记录。N1–N3 不依赖正式游戏运行时引入 Python；N4 以后再结合 TreeGrow 2.0 的 AI Provider 边界安排接入，避免提前扩大 Phase 3 的范围。

## 8. N0 结论

1. 当前搜索、战术验证、规则模拟、Worker 和模式 Adapter 已有较完整基础，应予以复用。
2. 当前战略评估仍是固定权重模型；这是神经网络最自然的首个实验替换点。
3. 当前 Benchmark 适合搜索性能与回归，不足以直接训练或证明神经网络棋力；需要补充真实历史局面、版本化战术位置集和明确标签来源。
4. TreeGrow 的地图区域图与生长树图是两类关系，且多个 Growth 节点可能占据同一 Area；异构图比简单栅格化更贴合数据结构，但应与 MLP 基线比较。
5. 第一版不需要 MuZero，也不需要让神经网络学习规则模拟。优先完成监督学习、Value Head、Policy Head 与现有搜索的融合验证。
6. 当前不修改正式 AI 行为，不引入 Python / ONNX 运行时依赖，不运行自我对弈或锦标赛。

后续进度、实验结论与设计变更统一在 [Issue #44 — 神经网络与混合搜索系统](https://github.com/zshebjtzs/tree-grow-game/issues/44) 维护，并同步更新本文。
