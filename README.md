<p align="center">
  <img src="docs/logo.svg" width="96" height="96" alt="Blog City 标志：夜里亮着灯的一栋像素大厦" />
</p>

<h1 align="center">博客之城 · Blog City</h1>

<p align="center">
  <b><a href="https://play.mukunjin.com">play.mukunjin.com</a></b>
</p>

<p align="center">
  <a href="https://react.dev"><img height="20" alt="React" src="https://img.shields.io/badge/React-61DAFB?logo=react&logoColor=white&style=flat-square" /></a>
  <a href="https://threejs.org"><img height="20" alt="three.js" src="https://img.shields.io/badge/three.js-000000?logo=threedotjs&logoColor=white&style=flat-square" /></a>
  <a href="https://vitejs.dev"><img height="20" alt="Vite" src="https://img.shields.io/badge/Vite-646CFF?logo=vite&logoColor=white&style=flat-square" /></a>
  <a href="https://pages.cloudflare.com"><img height="20" alt="Cloudflare Pages" src="https://img.shields.io/badge/Cloudflare_Pages-F38020?logo=cloudflarepages&logoColor=white&style=flat-square" /></a>
  <a href="LICENSE"><img height="20" alt="MIT License" src="https://img.shields.io/badge/license-MIT-FFCF7A?style=flat-square&labelColor=0b1018" /></a>
</p>

把[中文独立博客列表](https://github.com/timqian/chinese-independent-blogs)变成一座 3D 像素城市：
**每个博客是一栋楼**，越活跃楼越高、灯越亮，久未更新的缩在城郊。

![夜空下的城市：越新的博客灯越亮](docs/1.png)

![点开一栋楼：楼高、活跃度、最近发文时间和标签，以及打开博客的入口](docs/2.png)

站点是纯静态的，托管在 **Cloudflare Pages**，没有数据库、没有服务端。

---

## 本地跑起来

```bash
npm install
npm run dev          # http://localhost:3210
```

## 数据从哪来

两份文件放在 `data/` 里，**都提交进仓库**，构建时只读它们、不碰网络：

| 文件 | 是什么 | 谁更新 |
| --- | --- | --- |
| `data/blogs-original.csv` | 上游名单的副本（MIT）：名称、网址、RSS、标签 | `npm run sync` 从 GitHub 拉：CI 用 raw.github（无缓存），本地优先 jsDelivr（raw 在国内常被墙） |
| `data/health.json` | 每篇博客最近发文时间、是否失效、失败原因 | `npm run sync` 拉 `indi.blog/api/blogs.json` |

`src/data/blogs.json` 是两者的合并结果（博客数量随名单变化，代码里不写死）：

```bash
npm run sync     # 拉 CSV + 状态接口，覆盖 data/ 下两份文件，然后重算城市快照
npm run data     # 只重算：data/ 的 CSV + health → src/data/blogs.json（零网络）
```

为什么把 CSV 存进仓库，而不是构建时去拉：

- **可复现**：同一个提交永远生成同一座城市，数字不会因为「今天 CDN 给了哪一版」而变；
- **构建不依赖网络**：Pages 构建只跑本地脚本，CDN 抽风不会让发布失败；
- **看得见**：上游加了哪个博客、改了哪一行，`git diff` 里就有，不藏在一次远程请求里。

代价是新鲜度等于「上次同步」：`.github/workflows/sync-health.yml` 每天 09:43（北京时间）拉一次，
**有变化才提交**，提交才触发部署。

上游的检测节奏（核对过它的仓库）：

- **每小时**：它的 Worker 检测到期的 RSS，写进 D1；
- **每天**：它的 Actions 把结果渲染进 README 并提交；
- **每天**：我们拉一次它的公开状态接口和名单 CSV。

## 数据更新工作流

每天 **09:43（北京时间）** 自动跑一次，定义在 `.github/workflows/sync-health.yml`。

```
拉上游 CSV（raw.github / jsDelivr）  → data/blogs-original.csv
拉状态接口（1 个请求）               → data/health.json
重算城市快照                         → src/data/blogs.json
                ↓
        三个文件有变化吗？
        没有 → 结束（不提交、不构建、不部署）
        有   → 提交 → Pages 看到 push → 构建 → 上线
```

| 什么时候跑 | 触发方式 | 结果 |
| --- | --- | --- |
| 每天 09:43 | 定时 | 有变化才提交，一天最多部署一次 |
| 改了 `scripts/sync-health.mjs` 或这个工作流 | push | 立即跑一次，验证改动 |
| 想立刻更新 | Actions → sync-health → Run workflow | 同上 |

本地等价操作：

```bash
npm run sync    # 拉 CSV + 状态接口，再重算（走网络）
npm run data    # 只重算，零网络
```

状态接口当次最多尝试 3 次；请求、JSON 解析或数据校验仍有异常时，什么都不写、退出码非 0，
工作流在构建、commit 和部署之前停止。不会只更新 CSV，也不会把失败状态写进仓库；站点继续用上一次成功的版本。
下一次自动重试是第二天 cron，人工修复后也可以手动 Run workflow，不必等待。

除了 HTTP 错误，以下情况同样拒绝发布：必需字段缺失或时间格式非法、跟踪的博客数或接口实际返回的发文时间数
较上一快照骤降超过 5%、失效博客数单次增减超过上一快照总数的 5%。这些限制用于拦住接口契约变化和上游异常，
命中后需要人工核查。`data/health.json` 本身缺失、损坏或没有时间戳时，本地重算和 CI 构建也会直接失败，
不会在丢掉健康状态后继续部署。

运行 `npm test` 可以验证这些发布门槛；相机/选中的取消与清理路径也在这套测试里
（`scripts/interaction.test.mjs`）。

## 计算公式

所有数值都在生成数据时算好写进 JSON，前端不再随机；刷新页面、换设备，城市长得一模一样。

### 活跃度

```
fresh = 1 / (1 + 距上次发文的天数 / 90)
```

1 天 ≈ 0.99、30 天 ≈ 0.75、90 天 ≈ 0.5、一年 ≈ 0.2。

几种特殊情况：

| 情况 | fresh | 说明 |
| --- | --- | --- |
| 状态接口标为失效（`deadSince` 已写入） | 0 | `dead = true` |
| CSV 里没有 RSS 地址 | 0 | `noFeed = true`，永远无法检测 |
| 有 RSS 但抓不到发文时间（刚建站、只有 sitemap） | 0.5 | 未知不该等于「很新」 |

数据来自列表自己的公开状态接口 `https://indi.blog/api/blogs.json`（每小时由它的 Worker 重新检测、
响应缓存 1 小时）。它的 Worker 已经处理了所有 RSS 的坑：证书错误、sitemap、缺失时区、被当成构建时间的
`updated`、域名复活。判定阈值是：明确错误（SSL、不是 feed、404/410/530）持续 1 天、其它错误持续 7 天
判为疑似失效，满 90 天为已失效。我们只做一次字段映射：

```
lastPost.publishedAt → lastPostAt（unix 秒）
dead + failingSince  → deadSince
error                → reason
```

`scripts/sync-health.mjs` 拉一次接口（1 个请求，约 1 秒）写成 `data/health.json`，每天 09:43（北京时间）
由 GitHub Actions 执行（`.github/workflows/sync-health.yml`）。快照没有实质变化时不提交、不重新部署，
因为 `fresh` 是构建时用「快照时间 − lastPostAt」算的，快照放旧几天也不会失真。

### 楼

```
breadth = min(标签数, 8) ÷ 8                 // 兴趣广度
j       = 由 blog.id 哈希得到的 0~1 定值      // 同一个博客永远同一栋楼
pct     = 1 − 该博客在「未失效博客按 fresh 排序」中的名次 ÷ (未失效总数 − 1)
          // 最新的一栋 = 1，最久没更新的 = 0

score   = 0.20 · fresh^0.9 + 0.80 · pct^1.2

楼高     = (14 + 200 × score) × 1.6            // 22 ~ 342
楼层数   = round(楼高 ÷ 4.2)
亮窗比例 = 0.08 + 0.80 · fresh^0.75
楼宽     = (11.4 + 5.8 × breadth + 2.6 × j) × 1.6   // 约 19 ~ 32
楼深     = 楼宽 × (0.90 + 0.22 × j₂)
窗列数   = max(2, round(楼宽 ÷ 4.2))            // 中位数 6 列
窗格     = 每格留 14% 墙，灯占格的 72%          // git-city 那个比例（6px / 8px）

// 疑似失效的楼（不参与上面的排名）
楼高     = (9 + 13 · j) × 1.6               // 约 14 ~ 35
亮窗比例 = 0.015 + 0.02 · j
```

那三个 `× 1.6` 是同一个系数（`TOWER_SCALE`）：楼宽、楼深、楼高一起乘，楼还是原来那个瘦高比例，
只是整栋变大。单独加宽会把城市变成一片平房，所以胖和高等比来。

**为什么要放大。** 大道宽 12，楼宽中位数原先只有 15：街边的楼看着还没有路面宽，镜头一拉远就更像
一排小方块。放大之后楼宽中位数约 24，路网尺寸没动，所以是「街变窄了」的观感，而不是「整座城市被推
远、镜头跟着退」。窗格是另一套刻度（4.2 × 4.2 一格），不跟着楼一起放大：楼变高的同时窗户还是原来
那个尺寸，一栋楼多出来的是楼层数和窗列数。格子的疏密是单独调的——2.7 一列太碎，远看像一层噪点，
改成 4.2 之后中位数一栋楼 6 列，灯是方块而不是点。

**为什么楼高要掺一个 `pct`。** 这份名单是两极的：一成的博客这周发过文，一半已经一年多没动静。
如果楼高直接跟着 `fresh` 走，活跃的那批会全部挤在顶部、沉默的那批全部挤在底部，而且相邻名次的楼
高度几乎一样。远看就是「高的差不多高、矮的都很接近」，中间还有重叠（一个三个月没写的楼可能比
昨天刚发的还高）。

先排名、再用 `^1.2` 拉开，每个活跃度区间各占一段天际线，区间之间不重叠：

| fresh | 楼高 |
| --- | --- |
| ≥ 0.9 | 288 ~ 342 |
| 0.7 ~ 0.9 | 232 ~ 288 |
| 0.5 ~ 0.7 | 182 ~ 232 |
| 0.3 ~ 0.5 | 139 ~ 182 |
| 0.1 ~ 0.3 | 83 ~ 139 |
| < 0.1 | 22 ~ 82 |

那 20% 的 `fresh` 权重保留了一点「绝对时间」的意义：楼高不能完全脱离「多久没写」，否则两栋看起来
一样高的楼可能差着一年。

### 摆在哪

没有网格。城市先由**路网**定形：从市中心放射出 8 条大道，外侧套环形路 —— **环之间的间距固定 460**，
不是 `0.34 / 0.62 / 0.88 × R` 这种比例。现在 4 环（460 / 920 / 1380 / 1840）。城市以后变大时**多长一环**，
而不是把已有的环往外推、把街区越拉越空（`环数 = ⌊0.92 × R ÷ 460⌋`）。
楼是一颗颗撒在道路之间的：按 `fresh` 从高到低，每栋楼取一个「以市中心为圆心的半径环」
（`r = R · √(i / n)`，保证面积上均匀），角度按**黄金角**（137.5°）逐个排开 + 少量抖动，然后用
AABB + 空间哈希做拒绝采样，撞到别的楼、或离路面太近就换个角度重试；连续撞到 55% 的尝试次数后，
才允许它往外圈滑。角度必须排，不能随机：相邻名次落在几乎同一个半径上，随机角度会把它们叠成
三五个一堆、中间留大空洞。

两个密度旋钮在 `src/lib/layout.ts` 顶部：`GAP`（楼与楼的最小间距，现为 15）和面积填充率 `DENSITY`
（越小越散，现为 0.16）。`DENSITY` 定的是路网有多大，不是楼有多大：楼放大 1.6 倍而它不动，半径就会
跟着涨 1.3 倍，镜头随之退远，屏幕上每栋楼还是原来那么大，等于白改。反过来把它调低，城市变大、楼变
稀，而且因为环距是常数，**多出来的面积会变成新的环**，而不是更宽的街区间隔。现在半径中位数 1590、
最远 2306，楼占圆盘 5.9%，最近邻中位间距 46（一栋楼宽 24）。

**放不下就整座城一起长大。** 一次完整布局要么全部落位，要么整盘退回：任何一栋楼在圆盘上找不到
干净的位置，就把半径乘 1.12 重画一遍（最多 2 倍），而不是把它硬塞进某个角落或者让两栋叠在一起。
所以名单变长、或者一下子进来一批标签很多的宽楼，城市会自己往外扩，路网、环路、雾、镜头都跟着
`extent` 走，不需要另外调参。半径还有个下限 `MIN_RADIUS = PLAZA + 60`：名单只剩几栋楼时，圆心一片
是半径 96 的广场，楼不能建在那里，得给环路上留出地方。

结果：最新的博客密集在市中心，久未更新的自然漂到边缘；没有两栋楼重叠（`assertNoOverlap` 在 dev
下每次布局都验一遍），也没有一条对齐的街道，但大道和环路把城市串成了一个整体。

### 市中心

中间是一片半径 96 的圆盘：外圈是环形车道，里面是绿岛，岛上是石台和一座雕塑：
**就是 BLOG CITY 这八个字母本身**，用 helvetiker bold 字样挤出 3.4 的厚度，高 21，立在石台上。

单一朝向（朝向默认机位），不是四面环绕的牌子：走过去一个字一个字读，背面就是反面。
一份几何、一次 draw call，没有贴图、没有拼字方块。字体数据是 three 自带的那份 typeface.json
（约 61 KB，gzip 后 +24 KB）。

楼和树都不许进这个圈（树让到半径 126 外，楼让到 128 外），所以转盘四周是一圈真正的空地。

大道上停着约 180 辆小车：车身、车厢、前后灯、四个轮子，共 8 个盒子拼成一辆，
全部烘焙进**一个 InstancedMesh**，构建时算一次，之后完全静止、零每帧开销。
一条车道朝外、一条朝内，间距是随机的，所以会自然地聚成车流，而不是均匀排队。

### 树

两遍：先沿每条大道两侧、每条环路内外侧种行道树（间距 24），再在空地里撒一些零散的。
种之前逐个检查，落在路面上、压到楼的地基上、或离另一棵树太近（< 19）的都丢掉。
当前约 1.9k 棵（城市半径也变大了，所以单位面积比之前更稀），
分阔叶和针叶两种，树干 / 阔叶 / 针叶各一个 InstancedMesh。

## 操作

| 操作 | 效果 |
| --- | --- |
| 左键拖动 | 平移城市（贴地滑动，范围锁在城区内） |
| 右键拖动 | 绕当前位置旋转、俯仰 |
| 滚轮 | 缩放，朝鼠标位置推近 |
| 点大厦 | 飞过去并打开卡片 |
| 点空白 · `Esc` | 收起卡片，相机停在当前帧（不飞回起点） |
| `R` | 随机看一间 |

平移有边界：`homeFor()` 按城市实际范围算出 `bound = reach × 1.12`，每帧把 `controls.target`
夹在 ±bound 内，并把相机平移相同的量。撞到边界时画面停住，视角方向不变。
OrbitControls 本身没有平移限制，这是补在它之后的一层。

地面是一块纯黑的圆盘（半径 26000，远超相机 12000 的远裁剪面），所以永远看不到它的边，
只剩下远处被雾吃掉的黑。没有自定义着色器。

空闲时城市会自己慢慢转（`autoRotateSpeed = 0.15`），你一动它就永久停下。
点大厦的飞行是一段 1.4 秒的缓出插值（`progress += delta × 0.7`，`1 - (1-p)³`），
机位从「背离城中心」的一侧看向楼的正面。这也是 git-city 的做法。

### 相机与选中是一条可取消的链路

以前相机有三套各自为政的状态：OrbitControls 的 pivot、飞行插值、以及回城插值。
飞行途中再点一栋楼会把插值覆盖一半，Esc 或拖拽也可能留下旧的飞行继续跑。
现在这三者合并到 `src/lib/cameraChain.ts` 的 `CameraChain`：

- 每次选中都带一个单调递增的 `token`（`src/lib/selection.ts`）。新 token 会作废旧飞行，
  旧飞行即使延迟到达也无法再推进；
- 新飞行从**当前帧的相机姿势**起步，所以中途换目标不会跳回上一段飞行的起点；
- `Esc`、按住左键拖动超过 3px、或滚轮缩放都会让飞行**停在当前帧**，相机不弹回；
- 同一栋楼连点两次不会重新起飞（`planSelection` 返回 `null`）；但拖动接管后再点它能飞回去；
- `prefers-reduced-motion: reduce` 下改为直接定位，选中态、光柱和卡片照常出现；
- 指针光标由 React 状态驱动（`.scene canvas.is-pointer`），选中/悬停清空或组件卸载时随之释放；
  光柱、光环、悬停线框的 geometry/material 在卸载时显式 `dispose()`。

浏览器复现步骤见下方「验收」。

## 部署

托管在 **Cloudflare Pages**，走 Git 集成：连一次仓库，之后每次 push 自动构建上线。

### 验收（手动复现）

`npm run dev` 打开页面后：

1. **快速点两栋不同的楼**：相机只飞向最后点的那栋，中途不会出现两段插值互相覆盖的抖动；
2. **飞行中按住左键拖动**：相机立即停在拖动处，松手后不再继续飞向原目标；
3. **飞行中按 `Esc`**：飞行停在当前帧（不跳回起点），卡片、光柱、悬停框消失，指针恢复默认；
4. **开启系统「减少动态效果」后点楼**：相机直接到位，卡片与光柱照常出现；
5. **同一栋楼连点两次**：第二次不会重新起飞。

同样的路径有自动化覆盖：

```bash
npm test    # 取消、失效 token、光标释放、disposeAll 等单元测试
```

仓库里还有一个可选的浏览器级检查（真 Chrome，走 CDP）。它依赖一个不写进
`package.json` 的可选包，所以按需安装：

```bash
npm install --no-save puppeteer-core
npm run dev                              # 终端 1
node scripts/browser-verify.mjs          # 终端 2，截图落在系统临时目录
```

开发构建会暴露一个只读的 `window.__cameraProbe` 供该脚本读取相机位置；
生产构建里没有它。


### 第一次（只做一次）

面板 → Workers & Pages → Create → **Pages** → **Connect to Git** → 选 `mukunjin/blog-city`：

```
Framework preset:  None
Build command:     npm run build:ci
Build output:      dist
```

就这两个字段要填。**不要**在面板里写长命令或配 `NODE_VERSION`：

- 构建命令收在 `package.json` 的 `build:ci` 里（`node scripts/build-blogs.mjs && vite build`，纯本地、不联网），面板里只有一句，改逻辑改仓库即可，不会出现「面板和仓库不一致」；
- Node 版本由仓库里的 `.node-version` 文件指定（`22`），Pages 的构建镜像会读它。

### 之后

```bash
git push          # 只有这一句
```

Pages 监听 push → 构建 → 上线，构建失败会发邮件。分支推送会生成独立预览：

```
main   → https://play.mukunjin.com                 （生产）
分支 X → https://x.blog-city.pages.dev             （预览，不影响生产）
```

改版式时开个分支推上去看效果，满意再合。回滚：项目 → Deployments → 选任意一次历史部署 → **Rollback**。

### 数据怎么更新

见上面的 [数据更新工作流](#数据更新工作流)：每天 09:43 自动同步，有变化才提交，提交才触发构建。

想改成每周或每小时，改 `.github/workflows/sync-health.yml` 里那行 `cron` 即可（构建额度 500 次/月，现在用不到 5%）。

### push 被拒绝怎么办

远端每天有一台机器人提交数据，本地放几天再推一定会落后。看到这个就够了：

```
! [rejected]  main -> main (fetch first)
```

三步解决：

```bash
git fetch origin
git merge origin/main --no-edit
git push
```

冲突通常只在两个数据文件里，一律用本地那份（它是最新同步的）：

```bash
git checkout --ours -- data src/data/blogs.json
npm run data
git add -A
git commit -m "chore: merge the bot's data sync"
git push
```

两点说明：

- **用 merge，不用 rebase**。rebase 过程中 `--ours` 指上游、`--theirs` 才指自己，很容易把数据取反；merge 里 `--ours` 就是当前分支。
- **`npm run data` 不能省**。它用 `data/` 里最新的 CSV 与状态重新生成 `src/data/blogs.json`，否则可能出现两个文件对应不同日期。

养成习惯：推之前先 `git fetch` 看 `git status -sb`，`behind` 不为 0 就先合并。

### 手动部署（一般用不上）

```bash
npm run deploy    # = build + wrangler pages deploy dist --project-name blog-city
```

需要 `CLOUDFLARE_API_TOKEN` 和 `CLOUDFLARE_ACCOUNT_ID` 两个环境变量。日常不用它，Git 集成已经覆盖。

## 添加新博客

1. 给上游仓库的 `blogs-original.csv` 提 PR 加一行：`名称, 网址, RSS, 标签`；
2. 上游合并后，本地跑 `npm run sync`（拉最新 CSV + 状态，重算城市快照）；
3. `git push` 发布。也可以什么都不做：CI 每天同步一次，第二天自动带上新楼。

刚加进来的博客第一次同步时通常还没有发文时间，会站在默认活跃度（0.5）附近；等上游抓到它的第一篇文章，楼高就按真实时间落定。

## 代码结构

```
shared/blogs.mjs        CSV 解析、去重、统计与快照构建（零依赖）
scripts/sync-health.mjs 拉上游 CSV 与状态接口，写 data/
scripts/build-blogs.mjs 读 data/ 生成 src/data/blogs.json
src/lib/metrics.ts      楼的视觉编码（高度 / 亮窗）
src/lib/layout.ts       城市平面：放射路网、拒绝采样落位
src/scene/Buildings.tsx 全部楼体一次 draw call，窗户由 shader 程序化绘制
src/scene/Backdrop.tsx  天空、星空、月亮、地面
src/ui/                 HUD、搜索目录、博客详情
data/                   上游名单与状态快照的本地副本
```

## 数据与致谢

- 名单来自 [timqian/chinese-independent-blogs](https://github.com/timqian/chinese-independent-blogs)，MIT License。
- 本项目以 [MIT](LICENSE) 发布。
- 3D 城市的玩法参考了 [srizzon/git-city](https://github.com/srizzon/git-city)（AGPL-3.0）；本项目代码为独立实现，未复制其源码。
- 楼体、天空、地面均为自制 shader，无第三方美术资源。
