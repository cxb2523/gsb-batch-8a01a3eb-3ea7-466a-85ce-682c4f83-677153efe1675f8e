# 拾取物生命周期：测试与复现说明

本目录覆盖护盾 / 生命两类拾取物的**生成、碰撞消耗、重开清理**生命周期。
测试使用 Node 内置测试运行器（`node:test`），**零额外依赖**，通过 `test/helpers/browser-globals.js`
提供最小的 `window` / `canvas` / `Image` / `Blob` 桩，使浏览器游戏代码可直接在 Node 下运行。

## 一、自动化测试（推荐）

前置：Node.js 18+（开发环境验证于 Node 24）。

```bash
cd FrontEnd
npm test
```

该脚本等价于：

```bash
node --import ./test/helpers/browser-globals.js --test
```

`--import` 预加载环境桩，并由 `--test` 自动发现 `test/` 下的 `*.test.js`。
定时器通过 `mock.timers` 虚拟化，因此护盾 7 秒延迟、3 秒持续、生命 3 秒间隔都可被确定性地快进，无需真实等待。

### 覆盖范围

| 测试文件 | 覆盖点 |
| --- | --- |
| `life-pickups.test.js` | 仅在缺命时生成；`生命 + 待拾取 ≤ 上限(5)` 的边界；满命不生成；吃到后从 `allGameObjects` 与 `lifeObjects` **同时移除**；越界非法拾取也不会突破上限；已移除对象不再参与碰撞；`removeGameObject` 不再误删末元素 |
| `shield-pickups.test.js` | 延迟后场上**最多一个**护盾；被拾取后按原延迟重新出现；保护期 3 个定时器到期正确清理；重复调度不会叠加第二个护盾；`teardownTimers` 取消待生成护盾；旧代际回调不再影响新局；`endGame` 后保护不能续命；吃到后双列表移除 |
| `collision-removal.test.js` | 普通/受保护两种状态下，被撞敌球都从 `allGameObjects` 与 `balls` 同时移除；最后一条命触发 `endGame` |
| `restart-lifecycle.test.js` | 走真实 `Game.restartGame()` 流程：旧生命定时器、护盾延迟、护盾计时、全部拾取物被清空；新局从满命、无护盾开始；快进超过所有旧回调截止时间后，旧回调不向新局添加对象、不改写 `shieldAvailable`；保护中途重开同样干净 |

## 二、手动复现（浏览器）

```bash
cd FrontEnd
npm install
npm run dev      # 打开终端给出的本地地址
```

1. **正常拾取**：等待约 7 秒出现蓝色护盾，控制泡泡撞上去 → 护盾图标消失、泡泡变蓝并出现倒计时环；3 秒后恢复，再过 7 秒场上重新出现且仅有一个护盾。
2. **生命上限**：先被敌球撞掉 1~2 条命，等待每 3 秒一次的红心生成；观察场上红心数始终满足 `当前生命 + 红心数 ≤ 5`，生命补满后不再出现红心；吃到红心后图标立即从画面消失且命数 +1。
3. **重开残留**：在场上存在红心 / 护盾（或护盾生效中）时故意死亡，点击画布重开；确认新一局开局为 5 命、无护盾环、无任何旧红心或护盾图标，且不会出现旧定时器"补刷"出来的对象。

## 三、关键不变量（实现约束）

- 任一时刻场上护盾数 ≤ 1；护盾被拾取后仍按 `Config.shieldAppereanceDelay` 重新出现。
- `player.amountOfLives + lifeObjects.length ≤ Config.maxAmountOfLives`，生成与消耗两侧都保证。
- 任何拾取物 / 敌球被消耗时，必须同时从 `allGameObjects` 与对应分类列表（`lifeObjects` / `shieldObjects` / `balls`）移除。
- 重开（`restoreDefaultState` + `Game.init`）清空全部定时器与对象；`generation` 代际标记作为第二道防线，保证即使有漏网回调也无法修改新局状态。
