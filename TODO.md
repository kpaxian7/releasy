# Releasy Open-Source Roadmap (TODO)

> 商业与开源定位：**Apache-2.0 开源核心 + 闭源 Releasy Pro 模块（ASO 优化建议、商店截图工坊等）+ 商标保护（Open-Core）**。

---

## 已完成 · v0.1.0 开源首发基线

### 许可证、品牌与治理文档
- [x] `LICENSE` 切换为官方 **Apache-2.0** 协议全文，并新增 `NOTICE` 版权与归属说明
- [x] `package.json` 与 `package-lock.json` 统一包名 `releasy` 与 `"license": "Apache-2.0"`
- [x] 新增 `TRADEMARKS.md`：明确开源版与商业版 Releasy Pro 的边界，Fork 再分发须更换名称与图标
- [x] 新增 `CONTRIBUTING.md`（采用 DCO `Signed-off-by`）、`SECURITY.md`、`CODE_OF_CONDUCT.md`、`CHANGELOG.md`、`.editorconfig` 及 `.github/`（Issue/PR 模板 + 三平台 GitHub Actions CI）
- [x] 更新中文 `README.md`、新增完整英文 `README.en.md`，并更新 `AGENTS.md` / `CLAUDE.md`

### 历史裁剪残留清理
- [x] 全面统一命名：`window.omnistore` 改为 `window.releasy`，窗口标题、`vault.js` `SERVICE_NAME` 与临时目录前缀全部统一为 `releasy`
- [x] 移除渲染层未使用的死 IPC：`platform:get`、`accounts:set-active`、`metadata:load`、`appstore:cancel-review-submission`
- [x] 移除只写不读且按商店全局覆盖的 `metadata.json`（Google 发布改为内存直传当前应用说明，杜绝跨应用串读）
- [x] 移除开源版不存在的旧数据迁移 `migrateLegacyAccountStorage` 与未实现占位分支
- [x] 重命名 `legacy-layout.css` 为 `base-layout.css`，并在 `tsconfig.json` 中正式开启 `noUnusedParameters: true`
- [x] 移除有崩溃隐患的 `dev:web` 脚本，将 `electron` 与 `@vitejs/plugin-react` 归入 `devDependencies`

### 高风险行为与安全隐私加固
- [x] **Google Play 提交保护**：移除 30 分钟内存启发式静默撤回逻辑，`commitGoogleEdit` 默认严格采用 `ERROR_IF_IN_REVIEW`
- [x] **账号解析改为 Fail-Closed**：显式传入的绑定 `accountId` 若已失效/被删，直接抛出 `ACCOUNT_NOT_FOUND` 阻断跨账号操作，绝不静默切换至其他激活账号
- [x] **Linux 密钥环强度检查**：`vault.js` 检测并拒绝 `safeStorage` 的 `basic_text` 明文/弱混淆回退后端，要求启用 `gnome-keyring` 或 `kwallet`
- [x] **沙盒与 IPC 边界加固**：`BrowserWindow` 显式开启 `sandbox: true`；`electron/ipc/security.js` 统一校验 `event.senderFrame` 来源、捕获未处理异常，并对所有文件读取/上传 IPC 实施本机路径授权白名单拦截
- [x] **CSP 与 AI 隐私默认保护**：`img-src` 收窄至 Apple / Google 官方图标截图 CDN；原始商店报错的 AI 翻译默认关闭（支持在设置中显式开启或在报错弹窗手动点击翻译）

### 跨进程收敛与自动化测试
- [x] 收敛单一语种注册表 `shared/locales.js`（统一 Apple、Google 语种映射与中英文显示名），`googleapis` 改为静态导入，主进程用户提示支持中英双语
- [x] 建立 Open-Core 工作台插件扩展点注册表 `src/extensions/registry.ts`
- [x] 新增 `node:test` 单元测试集（覆盖 ZIP/ZIP64、XML/二进制 Plist、AAB Protobuf Manifest、PNG 去透明通道与色彩块保留、JPEG 尺寸、ES256 JWT、Linux 密钥环检查、Fail-Closed 账号解析与文件路径白名单），并升级沙盒 Preload 冒烟测试

---

## 待办 · 品牌法务与分发构建（外部配套）

- [ ] 申请注册「Releasy」商标（中国 + 目标海外市场），注册前完成近似商标检索
- [ ] 接入 `electron-builder` 或 `Electron Forge` 桌面安装包构建流水线（`.dmg` / `.exe` / `.AppImage`）
- [ ] 配置 macOS Developer ID 代码签名与 Notarization、Windows 代码签名
- [ ] 接入 `electron-updater` 与 GitHub Releases 自动更新
- [ ] 按需将 `googleapis` 整包拆分为独立子包 `@googleapis/androidpublisher` + `@googleapis/playdeveloperreporting` + `google-auth-library` 以减小安装包体积

---

## 待办 · v0.2+ 架构演进路线

### 1. 主进程 TypeScript 化与共享 IPC Schema
- [ ] 主进程 `electron/` 迁移至 TypeScript，建立跨进程共享的 `ipc-contract.ts`（含运行时入参校验 schema），自动推导 `preload` 与渲染层类型，消除 payload 历史别名字段
- [ ] 统一所有 IPC 返回 `Result<T, StoreError>` 结构，将错误分类前移至 adapter 层，替代渲染层基于文本正则的错误识别与 `ERROR_TEXT_RE`

### 2. `StoreProvider` 抽象与更多商店接入
- [ ] 提炼标准 `StoreProvider` 接口（`listApps / listVersions / fetchListing / pushListing / uploadArtifact / submit / capabilities`），渲染层完全按 `capabilities` 驱动，为接入华为、小米、OPPO、vivo、Mac App Store 等商店做准备

### 3. UI 无关的 `core` 编排层与 CLI
- [ ] 将多步发布编排（推元数据 → 传包 → 提审、部分失败恢复）从 React hooks 抽离到独立的 `core` 层，并在此基础上提供面向 CI/CD 的 CLI

### 4. 长任务 Job 进度流与可取消机制
- [ ] 主进程引入 Job 模型（`jobId` + `webContents.send` 进度事件 + `AbortController` 取消），为大体积 `.ipa` / `.aab` 上传和构建处理轮询提供实时进度条与中途取消能力，替代整窗阻塞遮罩

### 5. 渲染层外部 Store 与本地持久化演进
- [ ] 引入轻量外部状态库（如 Zustand）按领域拆分 slice，消除 hooks 间大对象循环传参与手写 ref 镜像，将 `loadingKey` 改为按操作维度管理
- [ ] 拆分 `metadata-drafts.json`（绑定关系、截图草稿、界面状态独立存储），为本地持久化文件引入 `schemaVersion` 与迁移机制
- [ ] 将 `src/i18n/dictionary.ts` 拆分为按语种独立的 JSON 语言包，进一步降低社区贡献多语言翻译的门槛
