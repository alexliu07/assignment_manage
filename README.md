# 南大作业整合中心 · NJU Assignment Hub

本地优先的南京大学多平台作业、测试、课件与 C/C++ OJ 统一管理应用，支持 **Windows 绿色便携桌面版（Electron）** 与 **本地 Web 模式**，避免频繁切换标签页与重复登录。

## 核心特性

- **五平台统一聚合**：
  - **智汇南雍 (`lms.nju.edu.cn`)**：课程作业、在线测试与课件资料聚合，支持课件预览、已读状态同步、附件下载、页面内多文件上传/文字说明/草稿/提交/撤回，以及测试答卷与解析查看。
  - **作业提交系统 (`ams.nju.edu.cn`)**：按课程树拉取作业、题目与公式展示、分数与批改状态、开放期动态表单在线图文作答。
  - **学习通 (`i.chaoxing.com`)**：独立扫码或 Cookie 接入，支持课程作业/考试作答与提交、章节富文本阅读、音视频与文档预览及任务点状态查看。
  - **C语言 dotOJ (`114.212.200.233:9036`) & CPL 2026 · DotOJ (`public.oj.cpl.icu`)**：账号密码登录（本地 `AES-256-GCM` 加密凭据自动续签 JWT）、Markdown + KaTeX LaTeX 题面渲染、代码/Lab 提交与实时评测轮询。
- **内置在线 C/C++ IDE**：基于 CodeMirror 6，支持 C/C++ 标准库/头文件/代码片段智能补全、草稿自动保存、本机 GCC 编译运行、全样例一键对拍以及直接提交 OJ。
- **深色模式跟随系统**：默认实时跟随操作系统浅色/深色主题（含在线 IDE 编辑器与 Electron 窗口背景），同时支持顶部手动三态切换（跟随系统 / 浅色 / 深色）。
- **100% 本地运行与隐私保护**：无任何云端中转或遥测，登录 Cookie、本地加密密钥与缓存仅保存在本地 `data/`（或便携版同级 `nju-hub-data/`）目录中，且已严格从 Git 与打包产物中排除。

## 下载使用（Windows Portable 便携版）

1. 前往仓库的 **Releases** 页面（或 **Actions** 构建产物）下载 `NJU-Assignment-Hub-<version>-Portable.exe`。
2. 双击直接运行，无需安装。
3. 运行后会自动在 `.exe` 同级目录创建 `nju-hub-data/` 保存登录状态与缓存；移动软件时一并拷走该文件夹即可保留登录态。

## 本地开发与构建

环境要求：Node.js `>= 20`（如需使用扫码登录，系统需已安装 Microsoft Edge 或 Google Chrome；如需在在线 IDE 中本地编译运行，需安装 GCC/G++ 如 MSYS2 MinGW）。

```bash
# 安装依赖
npm install

# 本地 Web 模式启动（默认 http://localhost:3456）
npm run build
npm start

# 或直接双击 start.bat 启动 Web 模式

# 本地开发模式（前后端热更新）
npm run dev:server
npm run dev:client

# 构建 Windows Portable 便携版与免解压目录版（输出至 dist-win/）
npm run build:win
```

## Android 手机版（方案 A · Capacitor 独立 APK）

位于 `mobile/` 目录，复用 5 套平台适配器逻辑，精简掉在线 IDE，专为手机端优化：
- **核心保留**：5 平台作业/测试总览、Markdown + LaTeX 题面、**LMS 多文件上传/草稿/提交/撤回 + AMS 拍照压缩提交 + 学习通作答 + DotOJ 源码/Lab 提交**、精简课件列表（含 LMS 已读标记与附件原生打开）。
- **双引擎提醒**：
  - 临期倒计时精准本地通知（截止前 `24h / 6h / 2h`，已提交自动取消，支持夜间免打扰 `23:00–07:30`）。
  - Android 原生 `WorkManager` 后台定时巡检（15~120 分钟可调），检测新作业与登录过期即时通知，**无需云服务器**，手机连校园网或 VPN 即可直连校内 OJ。
- **内置原生 WebView 登录**：在 App 内完成南大统一身份认证（自动同步 LMS & AMS）与学习通登录。

本地构建 Android APK：
```bash
cd mobile
npm install
npm run build:android
cd android
./gradlew assembleDebug
# 产物：mobile/android/app/build/outputs/apk/debug/app-debug.apk
```

## GitHub Actions 自动构建与发布

仓库已内置两条工作流：
- [.github/workflows/build-windows.yml](.github/workflows/build-windows.yml)：自动构建 Windows Portable `.exe` 并执行隐私审计。
- [.github/workflows/build-android.yml](.github/workflows/build-android.yml)：自动在 `ubuntu-latest` 构建 Android `.apk`（含 `SHA256SUMS-android.txt`）。

推送 `v*` 标签（如 `git tag v1.0.0 && git push origin v1.0.0`）会自动创建 GitHub Release 并同时挂载 Windows Portable `.exe` 与 Android `.apk`。

## 仓库目录结构

```text
├── .github/workflows/   # GitHub Actions Windows 自动构建与发布工作流
├── client/              # React + Vite 前端（主界面、课件预览、CodeMirror 6 在线 C IDE）
├── electron/            # Electron 桌面主进程与应用图标
├── scripts/             # 图标生成与 app.asar 隐私隔离审计脚本
├── server/              # Express 本地后端与各平台适配器（LMS / AMS / 学习通 / DotOJ）
├── start.bat            # Windows Web 模式一键启动脚本
└── package.json         # 项目依赖与 electron-builder 打包配置
```

## 如何扩展更多平台

项目采用标准适配器模式（Adapter Pattern）：
1. 复制 `server/adapters/template.example.js` 为 `server/adapters/<platformId>.js`，继承 `BasePlatformAdapter` 并实现 `isLoggedInUrl`、`checkAuth`、`fetchCourses`、`fetchAllAssignments`、`fetchAssignmentDetail`（以及可选的 `submitAssignment`）。
2. 在 `server/adapters/registry.js` 中注册新的适配器实例。
3. 重启服务或重新构建即可自动接入侧边栏、筛选、排序、认证与详情抽屉。

## 开源协议

[MIT License](LICENSE)
