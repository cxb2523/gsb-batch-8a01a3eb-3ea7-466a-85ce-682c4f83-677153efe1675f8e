# Windows 桌面宿主

本目录包含 TreeGrow 的原生 Windows WebView2 桌面宿主。

## 架构

- **原生窗口：** 使用 Win32 API 与 C++17 实现；内嵌 Per-Monitor DPI V2 清单，按 DPI 缩放初始窗口尺寸，并通过 `WM_DPICHANGED` 处理跨显示器 DPI 变化。
- **网页运行时：** Microsoft Edge WebView2 Evergreen Runtime。
- **前端资源：** Vite 生产构建产物，复制到与可执行文件同级的 `www/` 目录。
- **虚拟源站：** `https://treegrow.local/`，通过 WebView2 虚拟主机映射直接指向 `www/`。
- **运行时依赖：** 不需要本地 HTTP 服务、Node.js 或 Python 进程。
- **前端能力：** 保留现有 ES Modules、Canvas 渲染器和模块化 AI Web Worker。

使用虚拟 HTTPS 源站是有意的设计：模块化 Worker 需要安全上下文，虚拟主机映射可以在不启动本地服务器的情况下提供安全源。

## 便携目录

GitHub Actions 工作流会组装以下目录结构：

```text
TreeGrow/
├── TreeGrow.exe
└── www/
    ├── index.html
    └── assets/
```

请始终将 `www/` 目录放在 `TreeGrow.exe` 旁边，不要单独移动可执行文件。

WebView2 浏览器配置数据（包括源站存储）单独保存在当前用户的 `%LOCALAPPDATA%\\TreeGrowGame\\WebView2` 目录下。因此，应用无需对安装或解压目录具有写入权限，配置数据也能在应用重启后保留。

## 运行环境要求

宿主声明了 Per-Monitor DPI V2 感知能力，避免 Windows 在高 DPI 显示器上对整个窗口进行位图缩放。窗口跨越不同 DPI 的显示器时，程序会应用系统建议的窗口边界，并据此调整 WebView2 客户区大小。

目标 Windows 计算机必须安装 **Microsoft Edge WebView2 Evergreen Runtime**。该运行时是系统级前置条件，不包含在便携 ZIP 中。

宿主会在当前 Windows 用户的 Local AppData 目录中显式创建 WebView2 用户数据目录，不会把浏览器配置文件写在可执行文件旁边。

**目标平台：** Windows 10/11 x64。

## 构建与验证

`windows-desktop.yml` 工作流会执行以下步骤：

1. 安装前端依赖并运行现有 Node.js 测试套件。
2. 使用适用于虚拟 HTTPS 源站的根相对路径构建前端。
3. 验证入口页面引用的资源，并确认 AI Worker 已生成。
4. 安装 WebView2 SDK，使用 CMake/MSVC x64 编译原生宿主。
5. 组装便携目录并上传 ZIP 构建产物。

原生宿主会在异步创建控制器期间保持 WebView2 环境对象有效；窗口关闭后忽略迟到的回调；跟踪并移除事件处理器；检查关键初始化和导航操作的结果，并报告页面导航或浏览器进程故障。

CI 还会以隐藏的 `--smoke-test` 模式启动打包后的可执行文件：加载实际本地游戏页面，检查游戏 Canvas 和前端模块的启动标记（包括应用 AI Worker 的创建），再将生成的 AI Worker 作为模块 Worker 启动，发送一个包含立即获胜行动的有效战术局面，并验证返回的父节点 ID 与目标区域 ID。

成功的 CI 运行可以验证编译、打包、WebView2 页面加载和模块 Worker 执行，但**不能替代在真实 Windows 桌面上的交互验收**。最终检查仍应包括正常可见启动、完成一局人机对战、存档与读档，以及断网环境下运行。

## 本地原生构建

配置 CMake 时，将 `WEBVIEW2_SDK_DIR` 指向 NuGet 包中的 `build/native` 目录，然后针对 x64 架构构建 `Release` 配置。
