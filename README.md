# Releasy

**中文** | **[English](./README.en.md)**

**Releasy** 是一款本地优先（Local-First）、开源（Apache-2.0）的跨平台应用商店发布桌面工作台，将 **Apple App Store Connect** 与 **Google Play Console** 的版本元数据、多语言更新说明、截图素材、安装包上传（`.ipa` / `.aab`）和提审发布收敛到同一套四步工作台中。

- **零账号登录、零中转服务端**：本仓库不含任何云端账号体系、遥测或中间服务器，所有商店 API 请求均由本机 Electron 主进程直连 Apple / Google 官方接口。（注：因 Google 官方 API 未提供应用线上状态与图标直读接口，主进程仅在必要时向公开的 `play.google.com/store/apps/details` 页面发起不携带任何凭据的只读请求——一是当 Reporting API 无记录时探测 HTTP 状态码以区分从未上架的首发草稿应用，二是读取公开页面的 `og:image` 以展示 Google Play 应用图标。）
- **凭据本机系统级加密与源级隔离**：App Store Connect `.p8` 私钥、Google Play 服务账号 JSON 与 AI 翻译 API Key 均通过操作系统钥匙串（Electron `safeStorage`）加密保存在本地；在 Linux 上强制要求启用系统密钥环（拒绝弱明文回退后端 `basic_text`）。BYOK AI 密钥按服务商 Origin 严格隔离存储，且远程接口强制要求 `https://`（仅本机回环地址 `localhost` / `127.0.0.1` / `::1` 允许 `http://` 以支持本地模型）。
- **自带密钥（BYOK）多语言翻译**：可在设置中接入任意 OpenAI 兼容接口（OpenAI、DeepSeek、OpenRouter 或本地 Ollama / LM Studio），支持按商店字符上限自动校验与缩写；报错信息的 AI 翻译默认关闭，仅在用户主动点击或显式开启时发送。

---

## 下载与安装

可直接前往 **[GitHub Releases](https://github.com/kpaxian7/releasy/releases)** 下载对应系统的预编译桌面安装包：

- **macOS（Apple Silicon M1–M4）**：`Releasy-<version>-mac-arm64.dmg`
- **macOS（Intel）**：`Releasy-<version>-mac-x64.dmg`
- **Windows（x64）**：`Releasy-<version>-win-x64-setup.exe`

> **安装与首次打开说明**
> - **macOS**：官方 Release 安装包已完成 **Apple Developer ID 签名与苹果官方公证（Notarized）**，将 `Releasy.app` 拖入 `/Applications`（应用程序）即可直接双击运行。（注：若自行从源码本地未签名打包，首次打开需执行 `xattr -cr /Applications/Releasy.app`。）
> - **Windows**：当前 Windows 安装包暂未附加商业代码签名证书，首次运行如遇 SmartScreen 弹窗提示「Windows 已保护你的电脑」，点击 **「更多信息」→「仍要运行」** 即可。

---

## 核心功能

1. **双端应用配对与多开发者账号管理**
   - 支持同时导入多个 App Store Connect API 密钥与 Google Play 服务账号，将同一产品的 iOS 与 Android 应用配对为一个工作单元（亦支持单端独立管理）；严格按绑定账号隔离（Fail-Closed），杜绝跨账号误提。
2. **统一四步发布流水线**
   - **`01` 基础信息**：双端应用名称、副标题/简短描述、完整描述、关键词、营销与隐私链接、App Store 审核联系信息及演示账号对比编辑与同步。
   - **`02` 更新内容**：多语言版本更新日志集中维护，一键 AI 批量翻译缺失语种并自动校验各商店字数限制。
   - **`03` 截图素材**：拖拽批量校验 PNG / JPEG 尺寸规范，iOS 截图上传前自动剥离 Alpha 透明通道（按白底合成并保留色彩配置），支持远端截图排序、替换与双端复用。
   - **`04` 安装包与提交**：
     - **App Store**：本地解析 `.ipa` 版本信息，通过 App Store Connect Build Upload API 分片直传构建、配置出口合规声明、选择自动或手动发布，并在二次确认后提交审核（自动检测开放审核单中是否混有其他待审内购/活动条目，防止误提团队其他成员的暂存项）。
     - **Google Play**：本地解析 `.aab` Protobuf Manifest 版本信息，上传 App Bundle、配置 `1%–100%` 分阶段灰度发布或受控手动发布（Managed Publishing）、默认严格保护审核中变更（`ERROR_IF_IN_REVIEW`），并在所有写入环节准确提示「尚未送审的更改（Changes not sent for review）」状态。
3. **商店错误分类与按需解读**
   - 本地 0ms 识别常见提审阻断错误（如合规 409/419、重复构建号、草稿应用首次发布限制等）并引导直达官方后台页面；未命中的长尾英文报错可按需通过 BYOK 模型翻译。

---

## 代码架构

项目采用 **Electron 主进程（ESM） + 沙盒窄桥接 Preload（CJS） + React 19 / TypeScript / Vite 渲染进程 + 跨进程共享配置** 的分层架构：

```text
releasy/
├── build-resources/            # 桌面端打包图标（.icns / .ico / .png）与 macOS Hardened Runtime 权限配置
├── electron-builder.yml        # 跨平台桌面安装包（DMG / NSIS / ZIP / AppImage）构建配置
├── shared/
│   ├── locales.js              # 跨进程共享的单一商店语种映射与中英文名称表
│   └── limits.js               # 跨进程共享的商店字段 Unicode 码点长度上限与安全裁剪工具
├── electron/
│   ├── main.js                 # 应用生命周期与单实例锁入口
│   ├── window.js               # 沙盒 BrowserWindow 创建、严格 CSP、外链白名单与未保存拦截
│   ├── preload.cjs             # contextIsolation + sandbox 窄 IPC 桥接（window.releasy）
│   ├── ipc/                    # 按领域拆分的受保护 IPC 处理器
│   │   ├── security.js         # IPC 来源校验、类型化异常兜底与独立主进程文件路径白名单
│   │   ├── system.js           # 工作区信息、文件对话框、偏好设置、BYOK AI 配置与翻译
│   │   ├── accounts.js         # 商店开发者账号与凭据导入/校验
│   │   ├── metadata.js         # 应用/版本列表、远端元数据拉取与推送、本地草稿
│   │   ├── screenshots.js      # 截图校验、批量上传、删除与重排
│   │   └── releases.js         # IPA/AAB 解析、构建上传轮询、出口合规、审核资料与提审发布
│   ├── adapters/
│   │   ├── apple/              # App Store Connect REST API & Build Upload API 适配器
│   │   ├── google/             # Google Play Android Publisher v3 & Reporting API 适配器（轻量子包）
│   │   └── translation.js      # 本地直连 OpenAI 兼容接口的批量翻译、超长缩写与 LRU 缓存
│   └── services/
│       ├── vault.js            # 基于 Electron safeStorage 的本地加密凭据库（含密钥环强度检查）
│       ├── aiConfig.js         # 按 Origin 隔离密钥与强制 HTTPS 的 BYOK AI 配置服务
│       ├── accounts.js         # 多开发者账号注册表
│       ├── credentials.js      # PKCS#8 .p8 与 Google 服务账号密钥校验解析
│       ├── appCache.js         # 账号应用缓存与 Fail-Closed 账号解析
│       ├── drafts.js           # 按领域拆分的本地持久化（配对/界面状态/截图队列/未同步文本草稿）
│       ├── archive.js          # 纯 Node ZIP/ZIP64 与 XML/二进制 Plist 解析器
│       ├── images.js           # PNG/JPEG 头解析与 iOS 截图去透明通道编码器
│       ├── mockStore.js        # 仅开发态可用的本地隔离沙盒 Mock 商店数据源（打包态自动熔断禁用）
│       └── storage.js          # 带文件锁与原子重命名的本地 JSON 持久化
├── src/
│   ├── App.tsx                 # 顶层工作区编排容器
│   ├── electron.d.ts           # window.releasy 完整类型契约
│   ├── types.ts                # 领域数据模型
│   ├── extensions/             # 工作台通用扩展插槽注册表与挂载组件（step1:extra..step4:extra）
│   ├── app/                    # 业务状态与商店同步 Hooks
│   ├── console/                # 统一控制台视图（配对页、引导页、侧栏版本轨、四步工作台）
│   ├── components/             # 布局、通知中心、设置页与商店错误弹窗
│   ├── i18n/                   # 中英双语词典与 Context
│   ├── utils/                  # 提交前校验器与商店错误分类器
│   └── styles/                 # 模块化样式表（支持亮/暗双主题）
└── tests/                      # 基于 node:test 的零额外依赖单元测试集
```

---

## 本地运行与测试

### 环境要求

- **Node.js** `>= 20.0.0 < 26.0.0`（推荐 LTS `22`，仓库内置 `.nvmrc`；注：Node 26 因上游 Electron 安装包解压兼容问题暂不支持）
- **操作系统**：macOS / Windows / Linux（Linux 需启用 `gnome-keyring` 或 `kwallet`；在中国大陆网络环境下访问 `googleapis.com` 需配置系统或 TUN 代理）

### 常用命令

```bash
# 1. 安装依赖
npm install

# 2. 启动本地开发模式（Vite 热更新 + Electron 主进程）
npm run dev

# 2b. 免真实商店凭证体验完整四步发布流程（独立 .mock-userdata 沙盒 + 自动生成测试 IPA/AAB/截图）
npm run dev:mock

# 3. 运行 ESLint 静态检查与单元测试
npm run lint
npm test

# 4. 全量 TypeScript 类型检查（渲染层 + 主进程 checkJs）并构建生产产物
npm run build

# 5. 运行 Electron 无头沙盒界面冒烟测试（需先执行 npm run build）
npm run smoke

# 6. 以生产构建产物启动桌面端
npm start

# 7. 构建本机系统桌面安装包（输出至 release/ 目录）
npm run dist
```

---

## 配置说明

1. **连接商店账号**
   - 启动后在首页点击对应商店卡片中的「查看获取步骤」，按内置引导生成并导入：
     - **App Store Connect**：`Issuer ID`、`Key ID` 与 `.p8` 私钥文件（需具备「App 管理」或更高权限）。
     - **Google Play Console**：Google Cloud 服务账号 `.json` 密钥文件（需启用 Android Publisher API 并在 Play Console 授予应用发布权限）。
2. **配置 AI 翻译（可选）**
   - 打开左侧栏底部 **「账号与设置」→「AI 翻译（自带密钥 · BYOK）」**。
   - 选择预设（`OpenAI` / `DeepSeek` / `OpenRouter` / `Ollama (Local)`）或填写任意兼容 `POST /v1/chat/completions` 的接口与密钥，点击「测试连接」验证后保存。

---

## 开源协议与商标说明（Open-Core）

- **开源代码许可**：本仓库代码采用 **[Apache License 2.0](./LICENSE)** 开源协议发布，详见 [LICENSE](./LICENSE) 与 [NOTICE](./NOTICE)。欢迎提交 Issue 与 Pull Request（贡献须遵守 DCO 签名规范，详见 [CONTRIBUTING.md](./CONTRIBUTING.md)）。
- **商标与衍生分发**：根据 Apache-2.0 第 6 条，开源许可**不授予**「Releasy」品牌名称与官方图标的商标权。Fork 或再分发衍生安装包/服务时须更换名称与图标，详见 [TRADEMARKS.md](./TRADEMARKS.md)。
- **Releasy 与 Releasy Pro**：本仓库维护跨平台商店发布的核心开源工作台；官方同时维护基于同一核心扩展的商业版 **Releasy Pro**（包含 ASO 智能优化建议、商店截图制作工具及签名安装包支持）。
- **安全漏洞报告**：请勿在公开 Issue 中披露安全问题，私密报告方式见 [SECURITY.md](./SECURITY.md)。
